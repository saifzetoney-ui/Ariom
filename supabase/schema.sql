-- Run this SQL in your Supabase project: SQL Editor -> New query -> Run

create table if not exists public.creator_profiles (
  id text primary key,
  tiktok_handle text not null default '',
  display_name text not null default '',
  follower_range text not null default '',
  niche text not null default '',
  about text not null default '',
  audience text not null default '',
  tone text not null default 'Punchy & direct',
  primary_goal text not null default '',
  goal_target text not null default '',
  post_frequency text not null default '',
  bottleneck text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.hook_history (
  id text primary key,
  profile_id text references public.creator_profiles(id) on delete set null,
  text text not null,
  platform text not null default 'tiktok',
  total integer not null default 0,
  grade text not null default 'C',
  model text not null default '',
  created_at timestamptz not null default now()
);

-- Index for fast recent history lookup
create index if not exists idx_hook_history_profile_created
  on public.hook_history (profile_id, created_at desc);

-- Grant table privileges for Supabase Secret / service_role key
grant all on table public.creator_profiles to service_role;
grant all on table public.hook_history to service_role;
