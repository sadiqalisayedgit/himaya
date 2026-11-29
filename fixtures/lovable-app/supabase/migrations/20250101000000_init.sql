create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default ''
);
alter table public.profiles enable row level security;
create policy "profiles: read own" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles: update own" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references auth.users(id),
  title text not null,
  price_cents integer not null check (price_cents > 0)
);
alter table public.listings enable row level security;
create policy "listings: anyone reads" on public.listings for select to anon, authenticated using (true);
create policy "listings: sellers add their own" on public.listings for insert to authenticated
  with check ((select auth.uid()) = seller_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references auth.users(id),
  listing_id uuid not null references public.listings(id),
  status text not null default 'pending',
  stripe_session_id text
);
alter table public.orders enable row level security;
create policy "orders: buyers read their own" on public.orders for select to authenticated
  using ((select auth.uid()) = buyer_id);
create index orders_buyer_idx on public.orders (buyer_id);

-- HIMAYA-FIXTURE: DATA-01 (messages between members, with row security never switched on)
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id),
  recipient_id uuid not null references auth.users(id),
  body text not null
);
