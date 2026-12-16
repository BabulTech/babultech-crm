-- AI settings (which model each feature uses, on/off, a monthly limit) and a
-- log of every AI call with its tokens and estimated cost. Read and written by
-- the server only (service role), after it has checked who is asking.

create table if not exists ai_settings (
  id smallint primary key default 1 check (id = 1),
  "summaryModel" varchar(60) not null default 'claude-haiku-5-5',
  "briefModel" varchar(60) not null default 'claude-haiku-5-5',
  "summaryEnabled" boolean not null default true,
  "briefEnabled" boolean not null default true,
  "monthlyLimitUsd" numeric(10,2) check ("monthlyLimitUsd" is null or "monthlyLimitUsd" >= 0),
  "updatedAt" timestamptz not null default now(),
  "updatedById" uuid references app_user(id) on delete set null
);
insert into ai_settings (id) values (1) on conflict (id) do nothing;

create table if not exists ai_usage (
  id uuid primary key default gen_random_uuid(),
  "userId" uuid references app_user(id) on delete set null,
  feature varchar(30) not null,
  model varchar(60) not null,
  "inputTokens" integer not null default 0,
  "outputTokens" integer not null default 0,
  "cacheReadTokens" integer not null default 0,
  "cacheWriteTokens" integer not null default 0,
  "costUsd" numeric(12,6) not null default 0,
  "durationMs" integer,
  success boolean not null default true,
  error text,
  "createdAt" timestamptz not null default now()
);
create index if not exists ai_usage_created_idx on ai_usage ("createdAt" desc);
create index if not exists ai_usage_user_idx on ai_usage ("userId", "createdAt" desc);

alter table ai_settings enable row level security;
alter table ai_usage enable row level security;
grant all on ai_settings, ai_usage to service_role;
