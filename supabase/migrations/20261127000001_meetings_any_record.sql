-- A meeting can be with anyone: as well as a prospect, lead or contact, with a
-- user (staff, a partner login or a customer login), a partner company or a
-- customer account.

alter table meeting drop constraint if exists "meeting_entityType_check";
alter table meeting add constraint "meeting_entityType_check"
  check ("entityType" in ('Prospect', 'Lead', 'Contact', 'User', 'Partner', 'Account'));

notify pgrst, 'reload schema';
