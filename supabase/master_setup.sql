-- =====================================================================
-- TripSplit v2.0 — Master Idempotent Database Setup (Tables + RLS + RPCs)
-- =====================================================================

-- 1. Tables
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  origin text not null,
  destination text not null,
  start_date date not null,
  end_date date not null,
  base_currency text not null default 'INR',
  join_code text not null unique,
  status text not null default 'active' check (status in ('active', 'closed')),
  created_by uuid not null references auth.users(id),
  version integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid references auth.users(id),
  display_name text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_date date not null default current_date,
  left_date date,
  budget_upi_paise bigint not null default 0 check (budget_upi_paise >= 0),
  budget_cash_paise bigint not null default 0 check (budget_cash_paise >= 0),
  created_at timestamptz not null default now(),
  unique (trip_id, user_id)
);

create table if not exists public.stops (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  name text not null,
  lat double precision,
  lng double precision,
  order_index double precision not null,
  travel_mode_from_prev text not null default 'car'
    check (travel_mode_from_prev in ('car', 'bus', 'train', 'flight', 'bike', 'walk')),
  arrival_at timestamptz,
  departure_at timestamptz,
  duration_mins integer check (duration_mins is null or duration_mins >= 0),
  notes text default '',
  version integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null,
  amount_paise bigint not null check (amount_paise > 0),
  category text not null check (category in ('stay', 'food', 'transport', 'activities', 'shopping', 'other')),
  expense_date date not null,
  paid_by_member_id uuid not null references public.trip_members(id),
  split_type text not null check (split_type in ('equal', 'exact')),
  is_fixed_upfront boolean not null default false,
  payment_mode text not null default 'upi' check (payment_mode in ('upi', 'cash')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.expense_splits (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id),
  share_paise bigint not null check (share_paise >= 0),
  unique (expense_id, member_id)
);

create table if not exists public.safety_cache (
  id uuid primary key default gen_random_uuid(),
  normalized_location text not null,
  travel_month integer not null check (travel_month between 1 and 12),
  advisory_json jsonb not null,
  updated_at timestamptz not null default now(),
  unique (normalized_location, travel_month)
);

create table if not exists public.join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id),
  attempted_at timestamptz not null default now()
);

-- 2. Indexes
create index if not exists idx_trip_members_trip on public.trip_members(trip_id);
create index if not exists idx_trip_members_user on public.trip_members(user_id);
create index if not exists idx_stops_trip_order on public.stops(trip_id, order_index, id);
create index if not exists idx_expenses_trip_date on public.expenses(trip_id, expense_date);
create index if not exists idx_expense_splits_trip on public.expense_splits(trip_id);
create index if not exists idx_expense_splits_expense on public.expense_splits(expense_id);
create index if not exists idx_join_attempts_user_time on public.join_attempts(user_id, attempted_at);

-- 3. Security Helpers
create or replace function public.is_trip_member(p_trip_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.trip_members
    where trip_id = p_trip_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_trip_admin(p_trip_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.trip_members
    where trip_id = p_trip_id and user_id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.is_trip_active(p_trip_id uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.trips
    where id = p_trip_id and status = 'active'
  );
$$;

-- 4. RLS Policies
alter table public.trips enable row level security;
alter table public.trip_members enable row level security;
alter table public.stops enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.safety_cache enable row level security;
alter table public.join_attempts enable row level security;

drop policy if exists "trips_select_member" on public.trips;
create policy "trips_select_member" on public.trips
  for select using (public.is_trip_member(id));

drop policy if exists "trips_update_admin_active" on public.trips;
create policy "trips_update_admin_active" on public.trips
  for update
  using (public.is_trip_admin(id) and status = 'active')
  with check (public.is_trip_admin(id));

drop policy if exists "trips_delete_admin" on public.trips;
create policy "trips_delete_admin" on public.trips
  for delete using (public.is_trip_admin(id));

drop policy if exists "members_select_member" on public.trip_members;
create policy "members_select_member" on public.trip_members
  for select using (public.is_trip_member(trip_id));

drop policy if exists "members_update_admin_active" on public.trip_members;
create policy "members_update_admin_active" on public.trip_members
  for update
  using (public.is_trip_admin(trip_id) and public.is_trip_active(trip_id))
  with check (public.is_trip_admin(trip_id) and public.is_trip_active(trip_id));

drop policy if exists "members_delete_admin_active" on public.trip_members;
create policy "members_delete_admin_active" on public.trip_members
  for delete using (public.is_trip_admin(trip_id) and public.is_trip_active(trip_id));

drop policy if exists "stops_select_member" on public.stops;
create policy "stops_select_member" on public.stops
  for select using (public.is_trip_member(trip_id));

drop policy if exists "stops_insert_active" on public.stops;
create policy "stops_insert_active" on public.stops
  for insert with check (public.is_trip_member(trip_id) and public.is_trip_active(trip_id));

drop policy if exists "stops_update_active" on public.stops;
create policy "stops_update_active" on public.stops
  for update
  using (public.is_trip_member(trip_id) and public.is_trip_active(trip_id))
  with check (public.is_trip_member(trip_id) and public.is_trip_active(trip_id));

drop policy if exists "stops_delete_active" on public.stops;
create policy "stops_delete_active" on public.stops
  for delete using (public.is_trip_member(trip_id) and public.is_trip_active(trip_id));

drop policy if exists "expenses_select_member" on public.expenses;
create policy "expenses_select_member" on public.expenses
  for select using (public.is_trip_member(trip_id));

drop policy if exists "expenses_update_owner_or_admin" on public.expenses;
create policy "expenses_update_owner_or_admin" on public.expenses
  for update
  using (public.is_trip_active(trip_id) and (created_by = auth.uid() or public.is_trip_admin(trip_id)))
  with check (public.is_trip_active(trip_id) and (created_by = auth.uid() or public.is_trip_admin(trip_id)));

drop policy if exists "expenses_delete_owner_or_admin" on public.expenses;
create policy "expenses_delete_owner_or_admin" on public.expenses
  for delete using (public.is_trip_active(trip_id) and (created_by = auth.uid() or public.is_trip_admin(trip_id)));

drop policy if exists "splits_select_member" on public.expense_splits;
create policy "splits_select_member" on public.expense_splits
  for select using (public.is_trip_member(trip_id));

drop policy if exists "safety_cache_read" on public.safety_cache;
create policy "safety_cache_read" on public.safety_cache
  for select using (auth.uid() is not null);

-- 5. RPCs
create or replace function public.create_trip(
  p_name text,
  p_origin text,
  p_destination text,
  p_start_date date,
  p_end_date date,
  p_currency text,
  p_display_name text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_trip_id uuid;
  v_code text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  v_code := upper(substr(md5(gen_random_uuid()::text), 1, 6));

  insert into public.trips (name, origin, destination, start_date, end_date, base_currency, join_code, created_by)
  values (p_name, p_origin, p_destination, p_start_date, p_end_date, coalesce(p_currency, 'INR'), v_code, auth.uid())
  returning id into v_trip_id;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date)
  values (v_trip_id, auth.uid(), trim(p_display_name), 'admin', p_start_date);

  return v_trip_id;
end;
$$;

create or replace function public.join_trip_by_code(
  p_join_code text,
  p_display_name text,
  p_joined_date date default current_date
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_attempts integer;
  v_trip public.trips%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select count(*) into v_attempts
  from public.join_attempts
  where user_id = auth.uid() and attempted_at > now() - interval '5 minutes';

  if v_attempts >= 10 then
    raise exception 'Too many join attempts. Please wait a few minutes.';
  end if;

  insert into public.join_attempts (user_id) values (auth.uid());

  select * into v_trip from public.trips where join_code = upper(trim(p_join_code));
  if v_trip.id is null then raise exception 'Invalid join code'; end if;
  if v_trip.status <> 'active' then raise exception 'This trip is already closed'; end if;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date)
  values (v_trip.id, auth.uid(), trim(p_display_name), 'member', p_joined_date)
  on conflict (trip_id, user_id) do nothing;

  return v_trip.id;
end;
$$;

create or replace function public.add_manual_member(
  p_trip_id uuid,
  p_display_name text,
  p_joined_date date default current_date
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member_id uuid;
begin
  if not public.is_trip_admin(p_trip_id) then
    raise exception 'Only Trip Admin can add members manually';
  end if;
  if not public.is_trip_active(p_trip_id) then
    raise exception 'Trip is closed';
  end if;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date)
  values (p_trip_id, null, trim(p_display_name), 'member', p_joined_date)
  returning id into v_member_id;

  return v_member_id;
end;
$$;

create or replace function public.update_my_budget(
  p_trip_id uuid,
  p_upi_paise bigint,
  p_cash_paise bigint
) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.is_trip_active(p_trip_id) then raise exception 'Trip is closed'; end if;

  update public.trip_members
  set budget_upi_paise = greatest(0, p_upi_paise),
      budget_cash_paise = greatest(0, p_cash_paise)
  where trip_id = p_trip_id and user_id = auth.uid();
end;
$$;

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
  p_splits jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_expense_id uuid;
  v_split_sum bigint;
begin
  if not public.is_trip_member(p_trip_id) then raise exception 'Not a trip member'; end if;
  if not public.is_trip_active(p_trip_id) then raise exception 'Trip is closed'; end if;

  select coalesce(sum((elem->>'sharePaise')::bigint), 0) into v_split_sum
  from jsonb_array_elements(p_splits) elem;

  if v_split_sum <> p_amount_paise then
    raise exception 'Split total (%) does not match expense amount (%)', v_split_sum, p_amount_paise;
  end if;

  insert into public.expenses (
    trip_id, title, amount_paise, category, expense_date,
    paid_by_member_id, split_type, is_fixed_upfront, payment_mode, created_by
  ) values (
    p_trip_id, p_title, p_amount_paise, p_category, p_expense_date,
    p_paid_by_member_id, p_split_type, p_is_fixed_upfront, p_payment_mode, auth.uid()
  ) returning id into v_expense_id;

  insert into public.expense_splits (expense_id, trip_id, member_id, share_paise)
  select v_expense_id, p_trip_id, (elem->>'memberId')::uuid, (elem->>'sharePaise')::bigint
  from jsonb_array_elements(p_splits) elem
  where (elem->>'sharePaise')::bigint > 0;

  return v_expense_id;
end;
$$;

create or replace function public.clone_demo_trip(p_display_name text default 'Aman (You)')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_trip_id uuid;
  v_code text;
  m_aman uuid; m_riya uuid; m_karan uuid; m_neha uuid;
  e1 uuid; e2 uuid; e3 uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  v_code := upper(substr(md5(gen_random_uuid()::text), 1, 6));

  insert into public.trips (name, origin, destination, start_date, end_date, base_currency, join_code, created_by)
  values ('Rajasthan Trip (Demo)', 'Delhi', 'Udaipur', '2026-12-01', '2026-12-06', 'INR', v_code, auth.uid())
  returning id into v_trip_id;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date, budget_upi_paise, budget_cash_paise)
  values (v_trip_id, auth.uid(), trim(p_display_name), 'admin', '2026-12-01', 1200000, 300000) returning id into m_aman;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date, budget_upi_paise, budget_cash_paise)
  values (v_trip_id, null, 'Riya', 'member', '2026-12-01', 1000000, 200000) returning id into m_riya;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date, budget_upi_paise, budget_cash_paise)
  values (v_trip_id, null, 'Karan', 'member', '2026-12-01', 800000, 200000) returning id into m_karan;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_date, budget_upi_paise, budget_cash_paise)
  values (v_trip_id, null, 'Neha (Late Joiner)', 'member', '2026-12-04', 600000, 150000) returning id into m_neha;

  insert into public.stops (trip_id, name, lat, lng, order_index, travel_mode_from_prev, notes) values
    (v_trip_id, 'Delhi', 28.6139, 77.2090, 1000, 'train', 'Kickoff from New Delhi Railway Station'),
    (v_trip_id, 'Jaipur', 26.9124, 75.7873, 2000, 'train', 'Hawa Mahal & Pink City hotel'),
    (v_trip_id, 'Ajmer', 26.4499, 74.6399, 2500, 'car', 'Mid-route stop added on Day 3'),
    (v_trip_id, 'Pushkar', 26.4897, 74.5511, 3000, 'car', 'Sunset at Pushkar Lake'),
    (v_trip_id, 'Udaipur', 24.5854, 73.7125, 4000, 'bus', 'City of Lakes finale');

  insert into public.expenses (trip_id, title, amount_paise, category, expense_date, paid_by_member_id, split_type, is_fixed_upfront, payment_mode, created_by)
  values (v_trip_id, 'Jaipur Hotel Booking', 900000, 'stay', '2026-12-01', m_aman, 'equal', true, 'upi', auth.uid()) returning id into e1;
  insert into public.expense_splits (expense_id, trip_id, member_id, share_paise) values
    (e1, v_trip_id, m_aman, 300000), (e1, v_trip_id, m_riya, 300000), (e1, v_trip_id, m_karan, 300000);

  insert into public.expenses (trip_id, title, amount_paise, category, expense_date, paid_by_member_id, split_type, is_fixed_upfront, payment_mode, created_by)
  values (v_trip_id, 'Jaipur Rooftop Dinner', 240000, 'food', '2026-12-02', m_riya, 'equal', false, 'upi', auth.uid()) returning id into e2;
  insert into public.expense_splits (expense_id, trip_id, member_id, share_paise) values
    (e2, v_trip_id, m_aman, 80000), (e2, v_trip_id, m_riya, 80000), (e2, v_trip_id, m_karan, 80000);

  insert into public.expenses (trip_id, title, amount_paise, category, expense_date, paid_by_member_id, split_type, is_fixed_upfront, payment_mode, created_by)
  values (v_trip_id, 'Pushkar Scooter Rental', 120000, 'transport', '2026-12-04', m_karan, 'equal', false, 'cash', auth.uid()) returning id into e3;
  insert into public.expense_splits (expense_id, trip_id, member_id, share_paise) values
    (e3, v_trip_id, m_aman, 30000), (e3, v_trip_id, m_riya, 30000), (e3, v_trip_id, m_karan, 30000), (e3, v_trip_id, m_neha, 30000);

  return v_trip_id;
end;
$$;

-- 6. Explicit Role Grants & Realtime Publication
grant usage on schema public to anon, authenticated;
grant select, update, delete on public.trips to authenticated;
grant select, update, delete on public.trip_members to authenticated;
grant select, insert, update, delete on public.stops to authenticated;
grant select, update, delete on public.expenses to authenticated;
grant select on public.expense_splits to authenticated;
grant select on public.safety_cache to authenticated;
grant execute on all functions in schema public to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.trips;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.trip_members;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.stops;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.expenses;
  exception when duplicate_object then null;
  end;
end;
$$;