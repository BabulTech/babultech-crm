-- Learning from outreach: what was discussed on each touch, the lasting key
-- points about a prospect, and why a prospect was lost.

-- 1. Conversation notes on a logged touch.
alter table prospect_activity
  add column if not exists topics text[] not null default '{}',
  add column if not exists needs text,
  add column if not exists objections text,
  add column if not exists "nextStep" text,
  add column if not exists sentiment varchar(10) check (sentiment is null or sentiment in ('POSITIVE', 'NEUTRAL', 'NEGATIVE')),
  -- On a status change to lost / no fit: why, and what we would do differently.
  add column if not exists "lostReason" varchar(100),
  add column if not exists lesson text;
create index if not exists prospect_activity_topics_idx on prospect_activity using gin (topics);

-- 2. Key points: the lasting facts about a prospect, shown at the top of its page.
alter table prospect
  add column if not exists "keyPoints" jsonb not null default '{}'::jsonb,
  add column if not exists "keyPointsUpdatedAt" timestamptz,
  add column if not exists "keyPointsUpdatedById" uuid references app_user(id) on delete set null;

-- 3. The latest lost reason on the campaign entry, for filtering and counts.
alter table prospect_campaign_entry
  add column if not exists "lostReason" varchar(100),
  add column if not exists "lostLesson" text;

-- 4. The lists, editable in Settings.
insert into picklist (key, label, "groupName", "enumType", locked, description, "sortOrder")
values ('outreach_topic', 'Outreach discussion topics', 'Prospecting', null, false,
        'What was discussed on a call, reply or meeting, ticked when it is logged.', 960),
       ('lost_reason', 'Prospect lost reasons', 'Prospecting', null, false,
        'Why a prospect was lost or was no fit, asked when the status is set.', 970)
on conflict (key) do nothing;

insert into picklist_value ("picklistKey", value, label, "sortOrder")
values ('outreach_topic', 'Pricing', 'Pricing', 10), ('outreach_topic', 'Features', 'Features', 20),
       ('outreach_topic', 'Demo', 'Demo', 30), ('outreach_topic', 'Integration', 'Integration', 40),
       ('outreach_topic', 'Competitor', 'Competitor', 50), ('outreach_topic', 'Timeline', 'Timeline', 60),
       ('outreach_topic', 'Budget', 'Budget', 70), ('outreach_topic', 'Decision maker', 'Decision maker', 80),
       ('outreach_topic', 'Support', 'Support', 90), ('outreach_topic', 'Contract / terms', 'Contract / terms', 100),
       ('lost_reason', 'Price', 'Price', 10), ('lost_reason', 'Timing', 'Timing', 20),
       ('lost_reason', 'No real need', 'No real need', 30), ('lost_reason', 'Went with competitor', 'Went with competitor', 40),
       ('lost_reason', 'Pitched too early', 'Pitched too early', 50), ('lost_reason', 'Misread their requirements', 'Misread their requirements', 60),
       ('lost_reason', 'No response', 'No response', 70), ('lost_reason', 'Not the decision maker', 'Not the decision maker', 80),
       ('lost_reason', 'Other', 'Other', 90)
on conflict ("picklistKey", value) do nothing;

notify pgrst, 'reload schema';
