-- Dropdown colours, built-in values that cannot be deleted, and the outreach
-- campaign status as a list administrators manage in Settings.

-- 1. A colour for any dropdown value (one of the preset names the app draws),
--    and "system" values the code relies on: renamed, recoloured, reordered or
--    hidden, never deleted.
alter table picklist_value add column if not exists color text
  check (color is null or color in ('gray', 'blue', 'sky', 'teal', 'green', 'lime', 'amber', 'orange', 'red', 'pink', 'purple', 'indigo'));
alter table picklist_value add column if not exists system boolean not null default false;

create or replace function delete_picklist_value(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_locked boolean; v_system boolean;
begin
  if not (app_is_internal() and app_has_permission('admin:*')) then
    raise exception 'Only an administrator can change dropdown values.' using errcode = '42501';
  end if;
  select p.locked, v.system into v_locked, v_system from picklist_value v join picklist p on p.key = v."picklistKey" where v.id = p_id;
  if v_locked then
    raise exception 'Workflow values cannot be deleted. Hide it instead.';
  end if;
  if v_system then
    raise exception 'This is a built-in value the CRM relies on, so it cannot be deleted. Rename or hide it instead.';
  end if;
  delete from picklist_value where id = p_id;
end $$;

-- 2. Priority colours.
update picklist_value set color = c.color
  from (values ('LOW', 'gray'), ('MEDIUM', 'blue'), ('HIGH', 'amber'), ('IMPORTANT', 'purple'), ('URGENT', 'orange'), ('EMERGENCY', 'red')) c(value, color)
 where "picklistKey" = 'prospect_priority' and picklist_value.value = c.value and picklist_value.color is null;

-- 3. Outreach campaign status.
insert into picklist (key, label, "groupName", "enumType", locked, description, "sortOrder")
values ('prospect_campaign_status', 'Prospect campaign status', 'Prospecting', null, false,
        'Where a prospect stands in an outreach campaign. The built-in statuses drive Quick log, qualifying, analytics and reminders, so they can be renamed, recoloured, reordered or hidden, but not deleted.', 940)
on conflict (key) do nothing;

insert into picklist_value ("picklistKey", value, label, "sortOrder", color, system)
values ('prospect_campaign_status', 'new', 'New', 10, 'gray', true),
       ('prospect_campaign_status', 'contacted', 'Contacted', 20, 'blue', true),
       ('prospect_campaign_status', 'following_up', 'Following up', 30, 'sky', true),
       ('prospect_campaign_status', 'replied', 'Replied', 40, 'amber', true),
       ('prospect_campaign_status', 'interested_meeting', 'Interested / meeting', 50, 'teal', true),
       ('prospect_campaign_status', 'won', 'Won', 60, 'green', true),
       ('prospect_campaign_status', 'lost', 'Lost', 70, 'red', true),
       ('prospect_campaign_status', 'no_fit', 'No fit / no response', 80, 'purple', true)
on conflict ("picklistKey", value) do update set system = true;

-- New statuses get a short lower-case code ("Call back later" → call_back_later),
-- like the built-in ones, so they fit the column and the activity history.
create or replace function add_picklist_value(p_list text, p_value text, p_label text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_list picklist%rowtype;
  v_value text := btrim(p_value);
  v_label text := btrim(p_label);
  v_row picklist_value%rowtype;
  v_base text;
  v_n int := 1;
begin
  if not app_can_write() then
    raise exception 'You do not have permission to add dropdown values.' using errcode = '42501';
  end if;

  select * into v_list from picklist where key = p_list;
  if not found then raise exception 'Unknown list.'; end if;
  if v_list.locked then
    raise exception '% is a workflow list. Its values can be renamed or hidden, but not added.', v_list.label;
  end if;
  if p_list = 'prospect_campaign_status' and not (app_is_internal() and app_has_permission('admin:*')) then
    raise exception 'Only an administrator can add campaign statuses.' using errcode = '42501';
  end if;
  if coalesce(v_value, '') = '' or coalesce(v_label, '') = '' then
    raise exception 'Give the value a name.';
  end if;
  if length(v_label) > 100 then
    raise exception 'That name is too long.';
  end if;

  select * into v_row from picklist_value
   where "picklistKey" = p_list and lower(label) = lower(v_label);
  if found then
    if not v_row.active then
      update picklist_value set active = true, "updatedAt" = now() where id = v_row.id returning * into v_row;
    end if;
    return to_jsonb(v_row);
  end if;

  if v_list."enumType" is not null then
    v_value := btrim(upper(regexp_replace(v_value, '[^A-Za-z0-9]+', '_', 'g')), '_');
    if v_value = '' then raise exception 'Give the value a name.'; end if;
    execute format('alter type %I add value if not exists %L', v_list."enumType", v_value);
  elsif p_list = 'prospect_campaign_status' then
    v_base := left(btrim(lower(regexp_replace(v_value, '[^A-Za-z0-9]+', '_', 'g')), '_'), 26);
    if v_base = '' then raise exception 'Give the status a name.'; end if;
    v_value := v_base;
    while exists (select 1 from picklist_value where "picklistKey" = p_list and value = v_value) loop
      v_n := v_n + 1;
      v_value := v_base || '_' || v_n;
    end loop;
  end if;

  insert into picklist_value ("picklistKey", value, label, "sortOrder")
  values (p_list, v_value, v_label,
          coalesce((select max("sortOrder") from picklist_value where "picklistKey" = p_list), 0) + 10)
  on conflict ("picklistKey", value) do update set active = true, label = excluded.label, "updatedAt" = now()
  returning * into v_row;

  return to_jsonb(v_row);
end $$;

-- The fixed list of statuses gives way to the Settings list. A status must be
-- one the list has (hidden ones too, so old records still save).
do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'prospect_campaign_entry'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table prospect_campaign_entry drop constraint %I', c);
  end loop;
end $$;

create or replace function prospect_campaign_entry_status_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from picklist_value where "picklistKey" = 'prospect_campaign_status' and value = new.status) then
    raise exception 'Status: choose one of the options.' using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists prospect_campaign_entry_status_check on prospect_campaign_entry;
create trigger prospect_campaign_entry_status_check
  before insert or update of status on prospect_campaign_entry
  for each row execute function prospect_campaign_entry_status_check();

-- 4. Search finds a status by its name in Settings.
create or replace function prospect_campaign_matches(
  p_campaign uuid, p_status text, p_search text,
  p_priority text default null, p_from timestamptz default null, p_to timestamptz default null, p_never boolean default false)
returns table (entry_id uuid, prospect_id uuid, business_name text, ord bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (
    select nullif(trim(coalesce(p_search, '')), '') as raw,
           '%' || replace(replace(replace(trim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat,
           nullif(regexp_replace(coalesce(p_search, ''), '\D', '', 'g'), '') as digits
  )
  select e.id, e."prospectId", p."businessName"::text,
         row_number() over (order by lower(p."businessName"), e."prospectId")
    from prospect_campaign_entry e
    join prospect p on p.id = e."prospectId"
    left join app_user u on u.id = e."assignedUserId"
    left join picklist_value pv on pv."picklistKey" = 'prospect_priority' and pv.value = e.priority
    left join picklist_value sv on sv."picklistKey" = 'prospect_campaign_status' and sv.value = e.status
    cross join q
   where e."campaignId" = p_campaign
     and (nullif(p_status, '') is null or e.status = p_status)
     and (nullif(p_priority, '') is null
          or (p_priority = '-' and e.priority is null)
          or e.priority = p_priority)
     and (not coalesce(p_never, false) or e."lastContactedAt" is null)
     and (p_from is null or e."lastContactedAt" >= p_from)
     and (p_to is null or e."lastContactedAt" < p_to)
     and (q.raw is null
       or p."businessName" ilike q.pat
       or p.region ilike q.pat
       or p."icpTier" ilike q.pat
       or u."fullName" ilike q.pat
       or pv.label ilike q.pat
       or coalesce(sv.label, e.status) ilike q.pat
       or exists (select 1 from prospect_phone ph where ph."prospectId" = p.id
                   and (ph.phone ilike q.pat
                        or (length(q.digits) >= 3 and regexp_replace(ph.phone, '\D', '', 'g') like '%' || q.digits || '%')))
       or exists (select 1 from prospect_email em where em."prospectId" = p.id and em.email ilike q.pat)
       or exists (select 1 from prospect_person pp where pp."prospectId" = p.id and (pp.name ilike q.pat or pp.email ilike q.pat)));
$$;

notify pgrst, 'reload schema';
