-- Himaya fixture. Never deploy this.
-- HIMAYA-FIXTURE: DATA-01 (orders has no row security)
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id),
  email text not null,
  total_paise integer not null
);
