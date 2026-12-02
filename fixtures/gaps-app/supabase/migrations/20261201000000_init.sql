-- HIMAYA FIXTURE. Never deploy.
create table public.member_roles (
  user_id uuid not null references auth.users (id),
  role text not null,
  primary key (user_id, role)
);
alter table public.member_roles enable row level security;
create policy "roles: own read" on public.member_roles for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.member_roles where user_id = (select auth.uid()) and role = 'admin')
$$;

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users (id) default auth.uid(),
  title text not null,
  created_at timestamptz not null default now()
);
alter table public.posts enable row level security;
create policy "posts: anyone reads" on public.posts for select to anon, authenticated using (true);
create policy "posts: authors write" on public.posts for insert to authenticated
  with check (author_id = (select auth.uid()));

-- Any signed-in user can comment; everyone can read comments.
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id),
  author_id uuid not null references auth.users (id) default auth.uid(),
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.comments enable row level security;
create policy "comments: anyone reads" on public.comments for select to anon, authenticated using (true);
create policy "comments: members add their own" on public.comments for insert to authenticated
  with check (author_id = (select auth.uid()));

-- Only staff write announcements.
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  html text not null,
  published_at timestamptz not null default now()
);
alter table public.announcements enable row level security;
create policy "announcements: anyone reads" on public.announcements for select to anon, authenticated using (true);
create policy "announcements: staff write" on public.announcements for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
