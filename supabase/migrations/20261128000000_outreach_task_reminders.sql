-- Outreach tasks get a time, notes, reminders and a calendar entry.
--
-- "dueAt" is the exact time when one was chosen; "dueDate" stays (the day, in
-- the person's zone) so every list, tab and the 08:05 summary keep working.
-- Each reminder is a row with the moment it fires and how: the bell, email or
-- both. A check every five minutes sends what is due, once, and skips a
-- reminder more than an hour late rather than sending stale news. The app
-- writes the title and body when the task is saved, so the check only sends.

alter table prospect_task
  add column if not exists "dueAt" timestamptz,
  add column if not exists notes text,
  add column if not exists "onCalendar" boolean not null default false,
  add column if not exists "calendarSequence" integer not null default 0;

create table if not exists prospect_task_reminder (
  id uuid primary key default gen_random_uuid(),
  "taskId" uuid not null references prospect_task(id) on delete cascade,
  "offsetMinutes" integer not null check ("offsetMinutes" between 0 and 43200),
  "remindAt" timestamptz not null,
  channel varchar(10) not null default 'BOTH' check (channel in ('BELL', 'EMAIL', 'BOTH')),
  title varchar(300) not null,
  body text,
  link varchar(500),
  "sentAt" timestamptz,
  skipped boolean not null default false,
  "createdAt" timestamptz not null default now()
);
create index if not exists prospect_task_reminder_task_idx on prospect_task_reminder ("taskId");
create index if not exists prospect_task_reminder_due_idx on prospect_task_reminder ("remindAt") where "sentAt" is null;

alter table prospect_task_reminder enable row level security;
drop policy if exists prospect_task_reminder_read on prospect_task_reminder;
-- Readable wherever its task is.
create policy prospect_task_reminder_read on prospect_task_reminder for select to authenticated
  using (exists (select 1 from prospect_task t where t.id = "taskId"));
grant select on prospect_task_reminder to authenticated;

create or replace function prospect_task_reminders_tick()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  -- Late by more than an hour, or the task is done: never sent.
  update prospect_task_reminder r set skipped = true, "sentAt" = now()
    from prospect_task t
   where t.id = r."taskId" and r."sentAt" is null and r."remindAt" <= now()
     and (r."remindAt" < now() - interval '1 hour' or t.status <> 'open' or t."assignedTo" is null);

  for v_row in
    select r.id, r.channel, r.title, r.body, r.link, r."taskId", t."assignedTo"
      from prospect_task_reminder r
      join prospect_task t on t.id = r."taskId"
      join app_user u on u.id = t."assignedTo" and u.status = 'ACTIVE' and u."deletedAt" is null
     where r."sentAt" is null and r."remindAt" <= now() and t.status = 'open'
     for update of r skip locked
  loop
    -- The person chose the bell, email or both for this reminder, so their
    -- choice is used directly rather than the general notification settings.
    insert into notification ("userId", kind, title, body, link, "entityType", "entityId", "inApp", "dedupeKey", "emailStatus")
    values (v_row."assignedTo", 'TASK_REMINDER', left(v_row.title, 300), v_row.body, v_row.link, 'ProspectTask', v_row."taskId",
            v_row.channel in ('BELL', 'BOTH'), 'task-reminder:' || v_row.id,
            case when v_row.channel in ('EMAIL', 'BOTH') then 'PENDING' end)
    on conflict ("userId", "dedupeKey") where "dedupeKey" is not null do nothing;
    update prospect_task_reminder set "sentAt" = now() where id = v_row.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function prospect_task_reminders_tick() from public, anon, authenticated;

select cron.unschedule('babultech-outreach-task-reminders') where exists (select 1 from cron.job where jobname = 'babultech-outreach-task-reminders');
select cron.schedule('babultech-outreach-task-reminders', '*/5 * * * *', 'select public.prospect_task_reminders_tick()');

notify pgrst, 'reload schema';
