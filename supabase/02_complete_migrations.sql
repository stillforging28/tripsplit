-- =============================================================================
-- TripSplit x Buddy — Complete Feature Migrations (Run AFTER master_setup.sql)
-- =============================================================================

-- 1. Multi-payer column & reminder scheduling fields
alter table public.expenses
  add column if not exists payers jsonb default null;

alter table public.trips
  add column if not exists reminder_frequency text not null default 'off'
    check (reminder_frequency in ('off', 'daily', 'weekly')),
  add column if not exists last_reminder_sent_at timestamptz default null;

-- 2. Hardened create_expense_with_splits RPC (includes trip_id + full validation)
drop function if exists public.create_expense_with_splits(
  uuid, text, bigint, text, date, uuid, text, boolean, text, jsonb
);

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
  v_id uuid;
  v_sum bigint;
  v_neg int;
begin
  if not exists (
    select 1 from public.trip_members where trip_id = p_trip_id and user_id = auth.uid()
  ) then
    raise exception 'Not authorized for this trip';
  end if;

  if not exists (
    select 1 from public.trips where id = p_trip_id and status = 'active'
  ) then
    raise exception 'Trip is closed';
  end if;

  if p_amount_paise <= 0 then
    raise exception 'Amount must be positive';
  end if;

  if jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'Splits required';
  end if;

  select
    coalesce(sum((e->>'sharePaise')::bigint), 0),
    count(*) filter (where (e->>'sharePaise')::bigint < 0)
  into v_sum, v_neg
  from jsonb_array_elements(p_splits) e;

  if v_neg > 0 then
    raise exception 'Shares cannot be negative';
  end if;

  if v_sum <> p_amount_paise then
    raise exception 'Split shares (%) must equal total amount (%)', v_sum, p_amount_paise;
  end if;

  if not exists (
    select 1 from public.trip_members where id = p_paid_by_member_id and trip_id = p_trip_id
  ) then
    raise exception 'Payer is not in this trip';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_splits) e
    where not exists (
      select 1 from public.trip_members m
      where m.id = (e->>'memberId')::uuid and m.trip_id = p_trip_id
    )
  ) then
    raise exception 'A split member is not in this trip';
  end if;

  if p_payers is not null then
    if (
      select coalesce(sum((e->>'paidPaise')::bigint), 0)
      from jsonb_array_elements(p_payers) e
    ) <> p_amount_paise then
      raise exception 'Payers total must equal amount';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_payers) e
      where (e->>'paidPaise')::bigint <= 0
         or not exists (
           select 1 from public.trip_members m
           where m.id = (e->>'memberId')::uuid and m.trip_id = p_trip_id
         )
    ) then
      raise exception 'Invalid payer entry';
    end if;
  end if;

  insert into public.expenses (
    trip_id, title, amount_paise, category, expense_date,
    paid_by_member_id, split_type, is_fixed_upfront, payment_mode, payers, created_by
  ) values (
    p_trip_id, trim(p_title), p_amount_paise, p_category, p_expense_date,
    p_paid_by_member_id, p_split_type, p_is_fixed_upfront, p_payment_mode, p_payers, auth.uid()
  )
  returning id into v_id;

  insert into public.expense_splits (expense_id, trip_id, member_id, share_paise)
  select v_id, p_trip_id, (e->>'memberId')::uuid, (e->>'sharePaise')::bigint
  from jsonb_array_elements(p_splits) e
  where (e->>'sharePaise')::bigint > 0;

  return v_id;
end;
$$;

grant execute on function public.create_expense_with_splits(
  uuid, text, bigint, text, date, uuid, text, boolean, text, jsonb, jsonb
) to authenticated;

-- 3. Hardened update_expense_with_splits RPC (checks payer, split members & multi-payers belong to trip)
create or replace function public.update_expense_with_splits(
  p_expense_id uuid,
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
  v_sum bigint;
  v_neg int;
  v_created_by uuid;
  v_is_admin boolean;
begin
  select created_by into v_created_by
  from public.expenses
  where id = p_expense_id and trip_id = p_trip_id;

  if v_created_by is null then
    raise exception 'Expense not found';
  end if;

  select exists (
    select 1 from public.trip_members
    where trip_id = p_trip_id and user_id = auth.uid() and role = 'admin'
  ) into v_is_admin;

  if not v_is_admin and v_created_by <> auth.uid() then
    raise exception 'Only the expense creator or trip admin can edit this expense';
  end if;

  if not exists (
    select 1 from public.trips where id = p_trip_id and status = 'active'
  ) then
    raise exception 'Trip is closed';
  end if;

  if p_amount_paise <= 0 then
    raise exception 'Amount must be positive';
  end if;

  if jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'Splits required';
  end if;

  select
    coalesce(sum((e->>'sharePaise')::bigint), 0),
    count(*) filter (where (e->>'sharePaise')::bigint < 0)
  into v_sum, v_neg
  from jsonb_array_elements(p_splits) e;

  if v_neg > 0 then
    raise exception 'Shares cannot be negative';
  end if;

  if v_sum <> p_amount_paise then
    raise exception 'Split shares (%) must equal total amount (%)', v_sum, p_amount_paise;
  end if;

  if not exists (
    select 1 from public.trip_members where id = p_paid_by_member_id and trip_id = p_trip_id
  ) then
    raise exception 'Payer is not in this trip';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_splits) e
    where not exists (
      select 1 from public.trip_members m
      where m.id = (e->>'memberId')::uuid and m.trip_id = p_trip_id
    )
  ) then
    raise exception 'A split member is not in this trip';
  end if;

  if p_payers is not null then
    if (
      select coalesce(sum((e->>'paidPaise')::bigint), 0)
      from jsonb_array_elements(p_payers) e
    ) <> p_amount_paise then
      raise exception 'Payers total must equal amount';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_payers) e
      where (e->>'paidPaise')::bigint <= 0
         or not exists (
           select 1 from public.trip_members m
           where m.id = (e->>'memberId')::uuid and m.trip_id = p_trip_id
         )
    ) then
      raise exception 'Invalid payer entry';
    end if;
  end if;

  update public.expenses
  set
    title = trim(p_title),
    amount_paise = p_amount_paise,
    category = p_category,
    expense_date = p_expense_date,
    paid_by_member_id = p_paid_by_member_id,
    split_type = p_split_type,
    is_fixed_upfront = p_is_fixed_upfront,
    payment_mode = p_payment_mode,
    payers = p_payers
  where id = p_expense_id and trip_id = p_trip_id;

  delete from public.expense_splits where expense_id = p_expense_id;

  insert into public.expense_splits (expense_id, trip_id, member_id, share_paise)
  select p_expense_id, p_trip_id, (e->>'memberId')::uuid, (e->>'sharePaise')::bigint
  from jsonb_array_elements(p_splits) e
  where (e->>'sharePaise')::bigint > 0;

  return p_expense_id;
end;
$$;

grant execute on function public.update_expense_with_splits(
  uuid, uuid, text, bigint, text, date, uuid, text, boolean, text, jsonb, jsonb
) to authenticated;

-- 4. Encrypted Chat Table + STRICT DM-Isolated & Anti-Spoofing RLS Policy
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
      where tm.trip_id = trip_messages.trip_id
        and tm.user_id = auth.uid()
        and (
          trip_messages.recipient_member_id is null
          or trip_messages.sender_member_id = tm.id
          or trip_messages.recipient_member_id = tm.id
        )
    )
  );

-- Anti-spoofing: sender_member_id MUST match the caller's own trip_members.id on EVERY insert!
drop policy if exists "trip_messages_member_insert" on public.trip_messages;
create policy "trip_messages_member_insert" on public.trip_messages
  for insert with check (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_messages.trip_id
        and tm.user_id = auth.uid()
        and trip_messages.sender_member_id = tm.id
    )
    and (
      trip_messages.recipient_member_id is null
      or exists (
        select 1 from public.trip_members r
        where r.id = trip_messages.recipient_member_id
          and r.trip_id = trip_messages.trip_id
      )
    )
  );

-- 5. Shared Squad Photo Vault Table + 400KB Payload Size Constraint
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

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'trip_photos_image_size_chk'
  ) then
    alter table public.trip_photos
      add constraint trip_photos_image_size_chk
      check (char_length(image_data) < 400000);
  end if;
end $$;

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

-- 6. Real-Time Settlement Payments Table (validates BOTH from & to members belong to the trip)
create table if not exists public.trip_settlements (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  from_member_id uuid not null references public.trip_members(id) on delete cascade,
  to_member_id uuid not null references public.trip_members(id) on delete cascade,
  amount_paise bigint not null check (amount_paise > 0),
  recorded_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (from_member_id <> to_member_id)
);

create index if not exists idx_trip_settlements_trip_created
  on public.trip_settlements(trip_id, created_at desc);

grant select, insert, delete on public.trip_settlements to authenticated;
alter table public.trip_settlements enable row level security;

drop policy if exists "trip_settlements_member_select" on public.trip_settlements;
create policy "trip_settlements_member_select" on public.trip_settlements
  for select using (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_settlements.trip_id and tm.user_id = auth.uid()
    )
  );

drop policy if exists "trip_settlements_member_insert" on public.trip_settlements;
create policy "trip_settlements_member_insert" on public.trip_settlements
  for insert with check (
    exists (
      select 1 from public.trip_members me
      where me.trip_id = trip_settlements.trip_id and me.user_id = auth.uid()
    )
    and exists (
      select 1 from public.trip_members a
      where a.id = trip_settlements.from_member_id and a.trip_id = trip_settlements.trip_id
    )
    and exists (
      select 1 from public.trip_members b
      where b.id = trip_settlements.to_member_id and b.trip_id = trip_settlements.trip_id
    )
  );

drop policy if exists "trip_settlements_member_delete" on public.trip_settlements;
create policy "trip_settlements_member_delete" on public.trip_settlements
  for delete using (
    exists (
      select 1 from public.trip_members tm
      where tm.trip_id = trip_settlements.trip_id and tm.user_id = auth.uid()
    )
  );

-- 7. Safety Cache Upsert RPC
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

-- 8. Composite Indexes & Realtime Publication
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

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trip_settlements'
  ) then
    alter publication supabase_realtime add table public.trip_settlements;
  end if;
end $$;

notify pgrst, 'reload schema';