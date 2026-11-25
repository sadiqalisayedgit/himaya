-- Himaya fixture: a deliberately vulnerable gift shop. Never deploy this.
-- Every planted weakness is marked with a HIMAYA-FIXTURE tag.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  is_admin boolean not null default false,
  credits integer not null default 0,
  loyalty_points integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
-- HIMAYA-FIXTURE: DATA-04 (owners can update every column, including is_admin and credits)
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique
);
alter table public.categories enable row level security;
create policy "categories: anyone can read" on public.categories
  for select to anon, authenticated using (true);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.categories (id),
  name text not null,
  description text not null default '',
  price_paise integer not null check (price_paise > 0),
  image_url text,
  active boolean not null default true
);
alter table public.products enable row level security;
create policy "products: anyone can read" on public.products
  for select to anon, authenticated using (true);

-- Guest checkout: user_id is null for guests.
-- HIMAYA-FIXTURE: DATA-01 (orders has no row security)
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id),
  email text not null,
  status text not null default 'pending',
  total_paise integer not null,
  currency text not null default 'INR',
  razorpay_order_id text,
  razorpay_payment_id text,
  stripe_session_id text,
  created_at timestamptz not null default now()
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid not null references public.products (id),
  quantity integer not null check (quantity > 0),
  unit_price_paise integer not null
);
alter table public.order_items enable row level security;
-- HIMAYA-FIXTURE: DATA-02 (any logged-in customer can read every order's items)
create policy "order_items: signed-in users can read" on public.order_items
  for select to authenticated using (true);

create table public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  line1 text not null,
  city text not null,
  pincode text not null,
  phone text not null
);
alter table public.addresses enable row level security;
create policy "addresses: read own" on public.addresses
  for select to authenticated using (user_id = (select auth.uid()));
-- HIMAYA-FIXTURE: DATA-02 (no role named and using (true): anyone can change any address)
create policy "addresses: anyone can update" on public.addresses
  for update using (true);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  user_id uuid not null references auth.users (id),
  rating integer not null check (rating between 1 and 5),
  body text not null
);
alter table public.reviews enable row level security;
create policy "reviews: anyone can read" on public.reviews
  for select to anon, authenticated using (true);
create policy "reviews: write own" on public.reviews
  for insert to authenticated with check (user_id = (select auth.uid()));
-- HIMAYA-FIXTURE: DATA-02 (the write check allows anything: a review can be handed to someone else)
create policy "reviews: update own" on public.reviews
  for update to authenticated using (user_id = (select auth.uid())) with check (true);

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  percent_off integer not null check (percent_off between 1 and 90),
  active boolean not null default true
);
alter table public.coupons enable row level security;
-- HIMAYA-FIXTURE: DATA-02 (admin rule reads user_metadata, which users can edit themselves)
create policy "coupons: admins manage" on public.coupons
  for all to authenticated
  using (((select auth.jwt()) -> 'user_metadata' ->> 'role') = 'admin')
  with check (((select auth.jwt()) -> 'user_metadata' ->> 'role') = 'admin');

create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  message text not null,
  created_at timestamptz not null default now()
);
alter table public.contact_messages enable row level security;
create policy "contact: anyone can send" on public.contact_messages
  for insert to anon, authenticated with check (true);

create table public.login_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code text not null,
  expires_at timestamptz not null
);
alter table public.login_codes enable row level security;

-- Staff teams share notes about corporate gifting accounts.
create table public.team_members (
  team_id uuid not null,
  user_id uuid not null references auth.users (id),
  primary key (user_id, team_id)
);
alter table public.team_members enable row level security;
create policy "team_members: read own" on public.team_members
  for select to authenticated using (user_id = (select auth.uid()));

-- HIMAYA-FIXTURE: DATA-06 (tenant reached through a join, no index leading with team_id)
create table public.team_notes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  author_id uuid not null references auth.users (id),
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.team_notes enable row level security;
create policy "team_notes: members read" on public.team_notes
  for select to authenticated
  using (exists (
    select 1 from public.team_members m
    where m.team_id = team_notes.team_id and m.user_id = (select auth.uid())
  ));
