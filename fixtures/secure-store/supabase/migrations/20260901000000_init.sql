-- Himaya fixture: the gift shop with every weakness fixed. Never deploy this.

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
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
-- Customers may change only their display name and avatar.
revoke update on public.profiles from anon, authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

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
  ai_summary text,
  active boolean not null default true
);
alter table public.products enable row level security;
create policy "products: anyone can read" on public.products
  for select to anon, authenticated using (true);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id),
  email text not null,
  status text not null default 'pending',
  total_paise integer not null,
  currency text not null default 'INR',
  razorpay_order_id text,
  razorpay_payment_id text unique,
  stripe_session_id text unique,
  stripe_payment_intent text,
  created_at timestamptz not null default now()
);
alter table public.orders enable row level security;
create policy "orders: read own" on public.orders
  for select to authenticated using (user_id = (select auth.uid()));
create policy "orders: cancel own" on public.orders
  for update to authenticated
  using (user_id = (select auth.uid()) and status = 'pending')
  with check (user_id = (select auth.uid()) and status = 'cancelled');
revoke update on public.orders from anon, authenticated;
grant update (status) on public.orders to authenticated;

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid not null references public.products (id),
  quantity integer not null check (quantity > 0),
  unit_price_paise integer not null
);
alter table public.order_items enable row level security;
create policy "order_items: read own" on public.order_items
  for select to authenticated
  using (order_id in (select o.id from public.orders o where o.user_id = (select auth.uid())));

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
create policy "addresses: add own" on public.addresses
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "addresses: update own" on public.addresses
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "addresses: delete own" on public.addresses
  for delete to authenticated using (user_id = (select auth.uid()));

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
create policy "reviews: update own" on public.reviews
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  percent_off integer not null check (percent_off between 1 and 90),
  active boolean not null default true
);
alter table public.coupons enable row level security;
-- Admin role comes from app_metadata, which only the server can set.
create policy "coupons: admins manage" on public.coupons
  for all to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin');

create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  message text not null,
  created_at timestamptz not null default now()
);
alter table public.contact_messages enable row level security;
create policy "contact: anyone can send" on public.contact_messages
  for insert to anon, authenticated
  with check (length(message) between 1 and 5000 and length(name) between 1 and 100 and position('@' in email) > 1);

create table public.login_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code text not null,
  expires_at timestamptz not null
);
alter table public.login_codes enable row level security;

create table public.team_members (
  team_id uuid not null,
  user_id uuid not null references auth.users (id),
  primary key (user_id, team_id)
);
alter table public.team_members enable row level security;
create policy "team_members: read own" on public.team_members
  for select to authenticated using (user_id = (select auth.uid()));

create table public.team_notes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null,
  author_id uuid not null references auth.users (id),
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.team_notes enable row level security;
create index team_notes_team_title on public.team_notes (team_id, title);
create index team_notes_team_created on public.team_notes (team_id, created_at);
create policy "team_notes: members read" on public.team_notes
  for select to authenticated
  using (team_id in (select m.team_id from public.team_members m where m.user_id = (select auth.uid())));

-- Each payment event is processed once: insert first, then act.
create table public.processed_payment_events (
  event_id text primary key,
  processed_at timestamptz not null default now()
);
alter table public.processed_payment_events enable row level security;

-- Every reward is linked to its order, so a refund can take it back.
create table public.loyalty_grants (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id),
  user_id uuid not null references auth.users (id),
  points integer not null,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);
alter table public.loyalty_grants enable row level security;
create policy "loyalty_grants: read own" on public.loyalty_grants
  for select to authenticated using (user_id = (select auth.uid()));

create table public.assistant_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  order_id uuid not null references public.orders (id),
  action text not null check (action in ('update', 'refund')),
  note text,
  status text not null default 'proposed',
  created_at timestamptz not null default now()
);
alter table public.assistant_proposals enable row level security;
create policy "assistant_proposals: read own" on public.assistant_proposals
  for select to authenticated using (user_id = (select auth.uid()));
create policy "assistant_proposals: add own" on public.assistant_proposals
  for insert to authenticated with check (user_id = (select auth.uid()) and status = 'proposed');

create table public.ai_usage (
  user_id uuid not null references auth.users (id),
  day date not null default current_date,
  calls integer not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
