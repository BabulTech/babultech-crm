-- Book a Meeting: a meeting with a prospect, lead or contact, sent to every
-- attendee (and the organiser's own login address) as a calendar invitation.
--
-- One meeting, many attendees. "sequence" goes up on every reschedule or
-- cancel so calendars update the event they already hold rather than adding a
-- second one (the iCalendar SEQUENCE rule). Lead and contact meetings also get
-- a MEETING row in activity (activityId), so they show in the timeline and My
-- Work. Written only by the server after its own permission checks; staff may
-- read.

create table if not exists meeting (
  id uuid primary key default gen_random_uuid(),
  "entityType" varchar(20) not null check ("entityType" in ('Prospect', 'Lead', 'Contact')),
  "entityId" uuid not null,
  "entityName" varchar(255),
  title varchar(255) not null,
  agenda text,
  "startAt" timestamptz not null,
  "durationMinutes" integer not null check ("durationMinutes" between 5 and 600),
  "timeZone" varchar(64) not null default 'Asia/Karachi',
  "meetingType" varchar(20) not null default 'ONLINE' check ("meetingType" in ('ONLINE', 'PHONE', 'IN_PERSON')),
  location varchar(500),
  status varchar(20) not null default 'SCHEDULED' check (status in ('SCHEDULED', 'CANCELLED', 'COMPLETED')),
  sequence integer not null default 0,
  "organizerId" uuid not null references app_user(id),
  "activityId" uuid,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists meeting_entity_idx on meeting ("entityType", "entityId");
create index if not exists meeting_organizer_start_idx on meeting ("organizerId", "startAt");

create table if not exists meeting_attendee (
  id uuid primary key default gen_random_uuid(),
  "meetingId" uuid not null references meeting(id) on delete cascade,
  name varchar(255),
  email varchar(320) not null,
  kind varchar(20) not null default 'EXTERNAL' check (kind in ('EXTERNAL', 'INTERNAL', 'ORGANIZER')),
  "userId" uuid references app_user(id),
  "emailStatus" varchar(20) not null default 'PENDING' check ("emailStatus" in ('PENDING', 'SENT', 'FAILED')),
  "createdAt" timestamptz not null default now()
);
create index if not exists meeting_attendee_meeting_idx on meeting_attendee ("meetingId");

alter table meeting enable row level security;
alter table meeting_attendee enable row level security;

drop policy if exists meeting_read on meeting;
create policy meeting_read on meeting for select to authenticated using (app_is_internal());
drop policy if exists meeting_attendee_read on meeting_attendee;
create policy meeting_attendee_read on meeting_attendee for select to authenticated using (app_is_internal());
grant select on meeting, meeting_attendee to authenticated;

notify pgrst, 'reload schema';
