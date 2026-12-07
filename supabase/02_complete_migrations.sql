-- =============================================================================
-- TripSplit x Buddy — Complete Feature Migrations (Run AFTER initial schema)
-- Covers: multi-payer expenses, reminders, encrypted chat, shared photo vault,
-- safety cache upsert RPC, and performance indexes.
-- =============================================================================

-- 1. Multi-payer column & reminder scheduling fields
alter table public.expenses
  add column if not exists payers jsonb default null;

alter table public.trips
  add column if not exists reminder_frequency text not null default 'off'
    check (reminder_frequency in ('off', 'daily', 'weekly')),
  add column if not exists last_reminder_sent_at timestamptz default null;

-- 2. Updated create_expense_with_splits RPC supporting optional p_payers
create or replace function public.create_expense_with_splits(
  p_trip_id uuid,
  p_title text,
  p_amount_paise bigint,
  p_category text,
  p_expense_date date,
  p_paid_by_member_id uuid,
  p_split_type text,
  p_is_fixed_upfront boolean,
  p_payment_mode text,
  p_splits jsonb,
  p_payers jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expense_id uuid;
  v_item jsonb;
  v_sum bigint := 0;
begin
  if not exists (
    select 1 from public.trip_members
    where trip_id = p_trip_id and user_id = auth.uid()
  ) then
    raise exception 'Not authorized for this trip';
  end if;

  if exists (
    select 1 from public.trips where id = p_trip_id and status = 'closed'
  ) then
    raise exception 'Trip is closed';
  end if;

  for v_item in select * from jsonb_array_elements(p_splits)
  loop
    v_sum := v_sum + (v_item->>'sharePaise')::bigint;
  end loop;

  if v_sum <> p_amount_paise then
    raise exception 'Split shares (%) must equal total amount (%)', v_sum, p_amount_paise;
  end if;

  insert into public.expenses (
    trip_id,
    title,
    amount_paise,
    category,
    expense_date,
    paid_by_member_id,
    split_type,
    is_fixed_upfront,
    payment_mode,
    payers,
    created_by
  ) values (
    p_trip_id,
    p_title,
    p_amount_paise,
    p_category,
    p_expense_date,
    p_paid_by_member_id,
    p_split_type,
    p_is_fixed_upfront,
    p_payment_mode,
    p_payers,
    auth.uid()
  )
  returning id into v_expense_id;

  for v_item in select * from jsonb_array_elements(p_splits)
  loop
    insert into public.expense_splits (expense_id, member_id, share_paise)
    values (
      v_expense_id,
      (v_item->>'memberId')::uuid,
      (v_item->>'sharePaise')::bigint
    );
  end loop;

  return v_expense_id;
end;
$$;

grant execute on function public.create_expense_with_splits(
  uuid, text, bigint, text, date, uuid, text, boolean, text, jsonb, jsonb
) to authenticated;

-- 3. Encrypted Group & 1-on-1 DM Messages Table
create table if not exists public.trip_messages (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  sender_member_id uuid references public.trip_members(id) on delete set null,
  recipient_member_id uuid references public.trip_members(id) on delete set null,
  ciphertext text not null,
  iv text not null,
  is_system_reminder boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_trip_messages_trip_created
  on public.trip_messages(trip_id, created_at asc);

grant select, insert on public.trip_messages to authenticated;
alter table public.trip_messages enable row level security;

drop policy if exists "trip_messages_member_select" on public.trip_messages;
create policy "trip_messages_member_select" on public.trip_messages
  for select using (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_messages.trip_id and tm.user_id = auth.uid()
    )
  );

drop policy if exists "trip_messages_member_insert" on public.trip_messages;
create policy "trip_messages_member_insert" on public.trip_messages
  for insert with check (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_messages.trip_id and tm.user_id = auth.uid()
    )
  );

-- 4. Shared Squad Photo Vault Table (Realtime INSERT & DELETE sync)
create table if not exists public.trip_photos (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  uploaded_by_member_id uuid references public.trip_members(id) on delete set null,
  fancy_name text not null,
  filename text not null,
  caption text not null default '',
  stop_name text not null default '',
  image_data text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_trip_photos_trip_created
  on public.trip_photos(trip_id, created_at desc);

grant usage on schema public to authenticated, anon;
grant select, insert, delete on public.trip_photos to authenticated;

alter table public.trip_photos enable row level security;
alter table public.trip_photos replica identity full;

drop policy if exists "trip_photos_member_select" on public.trip_photos;
create policy "trip_photos_member_select" on public.trip_photos
  for select using (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_photos.trip_id and tm.user_id = auth.uid()
    )
  );

drop policy if exists "trip_photos_member_insert" on public.trip_photos;
create policy "trip_photos_member_insert" on public.trip_photos
  for insert with check (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_photos.trip_id and tm.user_id = auth.uid()
    )
  );

drop policy if exists "trip_photos_member_delete" on public.trip_photos;
create policy "trip_photos_member_delete" on public.trip_photos
  for delete using (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_photos.trip_id and tm.user_id = auth.uid()
    )
  );

-- 5. Shared Route Safety Cache Upsert RPC
create table if not exists public.safety_cache (
  cache_key text primary key,
  location_name text not null,
  travel_month text not null,
  advisory jsonb not null,
  updated_at timestamptz not null default now()
);

create or replace function public.upsert_safety_cache(
  p_cache_key text,
  p_location_name text,
  p_travel_month text,
  p_advisory jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.safety_cache (cache_key, location_name, travel_month, advisory, updated_at)
  values (p_cache_key, p_location_name, p_travel_month, p_advisory, now())
  on conflict (cache_key)
  do update set
    advisory = excluded.advisory,
    updated_at = now();
end;
$$;

grant select on public.safety_cache to authenticated, anon;
grant execute on function public.upsert_safety_cache(text, text, text, jsonb) to authenticated, anon;

-- 6. Composite Indexes & Realtime Publication
create index if not exists idx_trip_members_trip_user on public.trip_members(trip_id, user_id);
create index if not exists idx_expenses_trip_date on public.expenses(trip_id, expense_date desc);
create index if not exists idx_stops_trip_order on public.stops(trip_id, order_index asc);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trip_messages'
  ) then
    alter publication supabase_realtime add table public.trip_messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trip_photos'
  ) then
    alter publication supabase_realtime add table public.trip_photos;
  end if;
end $$;

notify pgrst, 'reload schema';