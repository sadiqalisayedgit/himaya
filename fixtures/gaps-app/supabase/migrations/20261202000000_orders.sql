-- HIMAYA FIXTURE. Never deploy.
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  stripe_session_id text unique,
  amount_cents integer not null,
  currency text not null default 'INR',
  status text not null default 'pending'
);
alter table public.orders enable row level security;
create policy "orders: own read" on public.orders for select to authenticated
  using (user_id = (select auth.uid()));
