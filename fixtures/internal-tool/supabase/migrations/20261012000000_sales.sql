-- Himaya fixture: an internal sales dashboard. Never deploy this.
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  company text not null,
  contact_name text not null,
  email text not null,
  phone text,
  annual_value_paise bigint not null default 0
);
alter table public.customers enable row level security;

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  stage text not null,
  value_paise bigint not null
);
alter table public.deals enable row level security;
