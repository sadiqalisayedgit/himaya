-- HIMAYA-FIXTURE: DATA-05 (definer function, no fixed search_path, returns every order)
create function public.get_all_orders()
returns setof public.orders
language sql
security definer
as $$
  select * from public.orders order by created_at desc;
$$;
revoke execute on function public.get_all_orders() from public, anon;
grant execute on function public.get_all_orders() to authenticated;

-- Look-alike (must not be flagged): filters by auth.uid() and fixes search_path.
create function public.get_my_orders()
returns setof public.orders
language sql
security definer
set search_path = ''
as $$
  select * from public.orders where user_id = (select auth.uid()) order by created_at desc;
$$;
revoke execute on function public.get_my_orders() from public, anon;
grant execute on function public.get_my_orders() to authenticated;

-- HIMAYA-FIXTURE: DATA-03 (customers' invoices in a public bucket)
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', true);

-- Look-alike (must not be flagged): public marketing banners.
insert into storage.buckets (id, name, public) values ('banners', 'banners', true);

-- Used only by the server (service role) when a payment is captured.
create function public.add_loyalty_points(uid uuid, points integer)
returns void
language sql
set search_path = ''
as $$
  update public.profiles set loyalty_points = loyalty_points + points where id = uid;
$$;
revoke execute on function public.add_loyalty_points(uuid, integer) from public, anon, authenticated;
grant execute on function public.add_loyalty_points(uuid, integer) to service_role;
