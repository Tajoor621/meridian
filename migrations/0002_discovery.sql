create table if not exists target_profiles (
  id text primary key,
  user_id text not null,
  name text not null,
  keywords text not null default '',
  radius_km numeric not null default 8,
  center_lat double precision,
  center_lng double precision,
  city text,
  country text,
  created_at timestamptz not null default now()
);
create index if not exists target_profiles_user_idx on target_profiles (user_id);

create table if not exists saved_lists (
  id text primary key,
  user_id text not null,
  name text not null,
  created_at timestamptz not null default now()
);
create index if not exists saved_lists_user_idx on saved_lists (user_id);

create table if not exists list_items (
  id text primary key,
  list_id text not null,
  user_id text not null,
  status text not null default 'lead',
  notes text not null default '',
  tags text not null default '',
  last_contact text,
  source text,
  entity text not null,
  created_at timestamptz not null default now()
);
create index if not exists list_items_list_idx on list_items (list_id);
create index if not exists list_items_user_idx on list_items (user_id);

create table if not exists activity_log (
  id text primary key,
  user_id text not null,
  list_item_id text not null,
  action text not null,
  payload text not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists activity_log_item_idx on activity_log (list_item_id);
