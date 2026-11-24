-- Himaya fixture: a small shop backend whose only weakness is one no check names.
-- Never deploy this.

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price_paise integer not null check (price_paise > 0)
);
alter table public.products enable row level security;
create policy "products: anyone can read" on public.products
  for select to anon, authenticated using (true);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  status text not null default 'pending',
  created_at timestamptz not null default now()
);
alter table public.orders enable row level security;
create policy "orders: read own" on public.orders
  for select to authenticated using (user_id = (select auth.uid()));
create policy "orders: add own" on public.orders
  for insert to authenticated with check (user_id = (select auth.uid()));

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid not null references public.products (id),
  quantity integer not null check (quantity > 0)
);
alter table public.order_items enable row level security;
-- The weakness no check names: this checks that the product exists, not that the order is yours,
-- so any signed-in customer can read every order's items.
create policy "order_items: read" on public.order_items
  for select to authenticated
  using (exists (select 1 from public.products p where p.id = order_items.product_id));
create policy "order_items: add to own order" on public.order_items
  for insert to authenticated
  with check (order_id in (select o.id from public.orders o where o.user_id = (select auth.uid())));

-- Stores have codes in a fixed format, so Himaya can't invent test rows for them.
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z]{3}-[0-9]{4}$')
);
alter table public.stores enable row level security;
create policy "stores: anyone signed in can read" on public.stores
  for select to authenticated using (true);

create table public.store_notes (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id),
  author_id uuid not null references auth.users (id),
  body text not null
);
alter table public.store_notes enable row level security;
create policy "store_notes: own" on public.store_notes
  for all to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
