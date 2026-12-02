-- HIMAYA FIXTURE. Never deploy.
create table public.profiles (
  id uuid primary key references auth.users (id),
  display_name text not null default '',
  bio text not null default ''
);
alter table public.profiles enable row level security;
create policy "profiles: anyone reads" on public.profiles for select to anon, authenticated using (true);
create policy "profiles: edit own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Staff-only writes through an EXISTS check on the caller's role.
create table public.cms_pages (
  slug text primary key,
  html text not null
);
alter table public.cms_pages enable row level security;
create policy "cms: anyone reads" on public.cms_pages for select to anon, authenticated using (true);
create policy "cms: staff write" on public.cms_pages for all to authenticated
  using (exists (select 1 from public.member_roles r where r.user_id = auth.uid() and r.role = 'admin'))
  with check (exists (select 1 from public.member_roles r where r.user_id = auth.uid() and r.role = 'admin'));

-- A private journal: each member writes and reads only their own entries.
create table public.journal (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) default auth.uid(),
  entry_html text not null
);
alter table public.journal enable row level security;
create policy "journal: own" on public.journal for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
