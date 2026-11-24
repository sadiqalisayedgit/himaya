-- Returns only the caller's own orders; runs with the caller's rights.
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

-- Server-only helpers (service role).
create function public.reverse_loyalty_grant(p_order_id uuid, p_refunded_paise integer, p_total_paise integer)
returns void
language sql
set search_path = ''
as $$
  update public.loyalty_grants
     set points = points - (points * p_refunded_paise / greatest(p_total_paise, 1)),
         status = case when p_refunded_paise >= p_total_paise then 'reversed' else status end
   where order_id = p_order_id and status <> 'reversed';
$$;
revoke execute on function public.reverse_loyalty_grant(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.reverse_loyalty_grant(uuid, integer, integer) to service_role;

create function public.use_ai_budget(p_user_id uuid, p_limit integer)
returns boolean
language sql
set search_path = ''
as $$
  insert into public.ai_usage (user_id, day, calls) values (p_user_id, current_date, 1)
  on conflict (user_id, day) do update set calls = public.ai_usage.calls + 1
  returning calls <= p_limit;
$$;
revoke execute on function public.use_ai_budget(uuid, integer) from public, anon, authenticated;
grant execute on function public.use_ai_budget(uuid, integer) to service_role;

-- Invoices are private; each customer reads only their own folder.
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false);
create policy "invoices: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'invoices' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Public marketing banners.
insert into storage.buckets (id, name, public) values ('banners', 'banners', true);
