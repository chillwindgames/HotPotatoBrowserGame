-- Hot Potato initial schema. See README section 9.
-- Content tables (ladder, category, answer) hold real answers in production;
-- they are filled from the private content repository, never from this repo.

create table if not exists ladder (
  date          date primary key,
  status        text not null check (status in ('draft', 'approved', 'published')),
  published_at  timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists category (
  id            bigint generated always as identity primary key,
  ladder_date   date not null references ladder (date) on delete cascade,
  round         smallint not null check (round between 1 and 10),
  title         text not null,
  rule          text not null,
  difficulty    smallint not null check (difficulty between 1 and 10),
  unique (ladder_date, round)
);

create table if not exists answer (
  id            bigint generated always as identity primary key,
  category_id   bigint not null references category (id) on delete cascade,
  canonical     text not null,
  aliases       text[] not null default '{}',
  unique (category_id, canonical)
);

create table if not exists player (
  id                uuid primary key,
  display_name      text check (display_name is null or char_length(display_name) between 2 and 20),
  created_at        timestamptz not null default now(),
  last_seen_date    date not null,
  last_played_date  date,
  streak            integer not null default 0,
  best_streak       integer not null default 0,
  perfect_days      integer not null default 0
);
create index if not exists player_last_seen on player (last_seen_date);

-- One row per player per day. Round details are a small JSON array, so every
-- API call is one read and at most one write.
create table if not exists run (
  id                uuid primary key,
  player_id         uuid not null references player (id) on delete cascade,
  date              date not null,
  status            text not null check (status in ('active', 'exploded', 'perfect')),
  current_round     smallint not null check (current_round between 1 and 10),
  round_started_at  timestamptz not null,
  -- After this moment an active run counts as exploded (abandoned tab).
  expires_at        timestamptz not null,
  score             integer not null default 0,
  rounds            jsonb not null default '[]',
  pending           jsonb,
  attempts          smallint not null default 0,
  last_request      jsonb,
  share_code        text not null unique,
  flagged           boolean not null default false,
  created_at        timestamptz not null default now(),
  finished_at       timestamptz,
  version           integer not null default 0,
  unique (player_id, date)
);
create index if not exists run_date_score on run (date, score desc);

create table if not exists league (
  id            uuid primary key,
  name          text not null check (char_length(name) between 2 and 30),
  invite_code   text not null unique,
  owner_id      uuid references player (id) on delete set null,
  created_at    timestamptz not null default now()
);

create table if not exists league_member (
  league_id     uuid not null references league (id) on delete cascade,
  player_id     uuid not null references player (id) on delete cascade,
  joined_at     timestamptz not null default now(),
  primary key (league_id, player_id)
);
create index if not exists league_member_player on league_member (player_id);
