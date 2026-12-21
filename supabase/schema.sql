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

-- Official TikTok OAuth connection & synced analytics
create table if not exists public.tiktok_connections (
  id text primary key,
  open_id text not null default '',
  display_name text not null default '',
  username text not null default '',
  avatar_url text not null default '',
  bio_description text not null default '',
  follower_count bigint not null default 0,
  following_count bigint not null default 0,
  likes_count bigint not null default 0,
  video_count bigint not null default 0,
  access_token text not null default '',
  refresh_token text not null default '',
  expires_at timestamptz,
  synced_at timestamptz not null default now()
);

create table if not exists public.tiktok_videos (
  id text primary key,
  connection_id text not null default 'default' references public.tiktok_connections(id) on delete cascade,
  title text not null default '',
  duration integer not null default 0,
  cover_image_url text not null default '',
  share_url text not null default '',
  view_count bigint not null default 0,
  like_count bigint not null default 0,
  comment_count bigint not null default 0,
  share_count bigint not null default 0,
  create_time bigint not null default 0,
  synced_at timestamptz not null default now()
);

create index if not exists idx_tiktok_videos_conn_views
  on public.tiktok_videos (connection_id, view_count desc);

grant all on table public.tiktok_connections to service_role;
grant all on table public.tiktok_videos to service_role;
