-- Himaya fixture: a small social app. Never deploy this.

create table public.follows (
  follower_id uuid not null references auth.users (id),
  followee_id uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id)
);
alter table public.follows enable row level security;
create policy "follows: see own" on public.follows
  for select to authenticated using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));
create policy "follows: follow" on public.follows
  for insert to authenticated with check (follower_id = (select auth.uid()));
create policy "follows: unfollow" on public.follows
  for delete to authenticated using (follower_id = (select auth.uid()));

create table public.blocks (
  blocker_id uuid not null references auth.users (id),
  blocked_id uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);
alter table public.blocks enable row level security;
create policy "blocks: see own" on public.blocks
  for select to authenticated using (blocker_id = (select auth.uid()));
create policy "blocks: block" on public.blocks
  for insert to authenticated with check (blocker_id = (select auth.uid()));
create policy "blocks: unblock" on public.blocks
  for delete to authenticated using (blocker_id = (select auth.uid()));

-- True when the other person has blocked the caller. Filters on auth.uid(), fixed search_path.
create function public.has_blocked_me(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.blocks b where b.blocker_id = other and b.blocked_id = (select auth.uid())
  )
$$;
revoke execute on function public.has_blocked_me(uuid) from public, anon;
grant execute on function public.has_blocked_me(uuid) to authenticated;

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  creator_id uuid not null references auth.users (id),
  status text not null check (status in ('active', 'expired', 'cancelled')),
  current_period_end timestamptz not null
);
alter table public.subscriptions enable row level security;
create policy "subscriptions: see own" on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()) or creator_id = (select auth.uid()));

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users (id),
  body text not null,
  visibility text not null default 'public' check (visibility in ('public', 'followers', 'private')),
  publish_at timestamptz not null default now(),
  premium boolean not null default false,
  like_count integer not null default 0
);
alter table public.posts enable row level security;
create policy "posts: authors see their own" on public.posts
  for select to authenticated using (author_id = (select auth.uid()));
-- Missing: a check that the author hasn't blocked the reader.
create policy "posts: public posts" on public.posts
  for select to anon, authenticated
  using (visibility = 'public' and not premium and publish_at <= now());
-- Checks the post is for followers, but not that the reader follows the author.
create policy "posts: followers-only posts" on public.posts
  for select to authenticated
  using (visibility = 'followers' and not premium and publish_at <= now());
-- Checks a subscription ever existed, not that it is active.
create policy "posts: premium posts" on public.posts
  for select to authenticated
  using (premium and publish_at <= now() and exists (
    select 1 from public.subscriptions s
    where s.user_id = (select auth.uid()) and s.creator_id = posts.author_id
  ));
create policy "posts: write own" on public.posts
  for insert to authenticated with check (author_id = (select auth.uid()));
create policy "posts: edit own" on public.posts
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
create policy "posts: delete own" on public.posts
  for delete to authenticated using (author_id = (select auth.uid()));
-- Done correctly: users can't set like_count; only server code changes it.
revoke insert, update on public.posts from anon, authenticated;
grant insert (author_id, body, visibility, publish_at, premium) on public.posts to authenticated;
grant update (body, visibility, publish_at, premium) on public.posts to authenticated;

-- Done correctly: only the two people in a conversation can read it.
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users (id),
  recipient_id uuid not null references auth.users (id),
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.messages enable row level security;
create policy "messages: the two people read" on public.messages
  for select to authenticated
  using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));
create policy "messages: send unless blocked" on public.messages
  for insert to authenticated
  with check (sender_id = (select auth.uid()) and not public.has_blocked_me(recipient_id));

create function public.increment_like_count(p_post_id uuid) returns void
language sql set search_path = '' as $$
  update public.posts set like_count = like_count + 1 where id = p_post_id;
$$;
revoke execute on function public.increment_like_count(uuid) from public, anon, authenticated;
grant execute on function public.increment_like_count(uuid) to service_role;
