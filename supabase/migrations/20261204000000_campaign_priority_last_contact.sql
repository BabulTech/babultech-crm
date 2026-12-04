-- A priority for each prospect in a campaign (a list administrators manage in
-- Settings), and filtering a campaign's list by priority and by last contact.

alter table prospect_campaign_entry add column if not exists priority varchar(100);
create index if not exists prospect_campaign_entry_priority_idx on prospect_campaign_entry ("campaignId", priority);

insert into picklist (key, label, "groupName", "enumType", locked, description, "sortOrder")
values ('prospect_priority', 'Prospect priority', 'Prospecting', null, false,
        'How urgent a prospect is within a campaign, set on the prospect page beside its status.', 950)
on conflict (key) do nothing;

insert into picklist_value ("picklistKey", value, label, "sortOrder")
values ('prospect_priority', 'LOW', 'Low', 10), ('prospect_priority', 'MEDIUM', 'Medium', 20),
       ('prospect_priority', 'HIGH', 'High', 30), ('prospect_priority', 'IMPORTANT', 'Important', 40),
       ('prospect_priority', 'URGENT', 'Urgent', 50), ('prospect_priority', 'EMERGENCY', 'Emergency', 60)
on conflict ("picklistKey", value) do nothing;

-- The signatures change, so the old versions go first.
drop function if exists prospect_campaign_neighbors(uuid, text, text, uuid);
drop function if exists prospect_campaign_search(uuid, text, text, integer, integer);
drop function if exists prospect_campaign_matches(uuid, text, text);

-- p_priority: a priority code, or '-' for "no priority".
-- p_from / p_to: last contacted in [p_from, p_to). p_never: never contacted.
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
       or (case e.status
             when 'new' then 'New' when 'contacted' then 'Contacted' when 'following_up' then 'Following up'
             when 'replied' then 'Replied' when 'interested_meeting' then 'Interested / meeting'
             when 'won' then 'Won' when 'lost' then 'Lost' when 'no_fit' then 'No fit / no response'
             else e.status end) ilike q.pat
       or exists (select 1 from prospect_phone ph where ph."prospectId" = p.id
                   and (ph.phone ilike q.pat
                        or (length(q.digits) >= 3 and regexp_replace(ph.phone, '\D', '', 'g') like '%' || q.digits || '%')))
       or exists (select 1 from prospect_email em where em."prospectId" = p.id and em.email ilike q.pat)
       or exists (select 1 from prospect_person pp where pp."prospectId" = p.id and (pp.name ilike q.pat or pp.email ilike q.pat)));
$$;

create or replace function prospect_campaign_search(
  p_campaign uuid, p_status text, p_search text, p_offset integer, p_limit integer,
  p_priority text default null, p_from timestamptz default null, p_to timestamptz default null, p_never boolean default false)
returns table (entry_id uuid, total bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select m.entry_id, count(*) over ()
    from prospect_campaign_matches(p_campaign, p_status, p_search, p_priority, p_from, p_to, p_never) m
   order by m.ord
  offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 200);
$$;

create or replace function prospect_campaign_neighbors(
  p_campaign uuid, p_status text, p_search text, p_prospect uuid,
  p_priority text default null, p_from timestamptz default null, p_to timestamptz default null, p_never boolean default false)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with m as materialized (select * from prospect_campaign_matches(p_campaign, p_status, p_search, p_priority, p_from, p_to, p_never)),
  cur as (select ord from m where prospect_id = p_prospect),
  nm as (select lower(coalesce((select "businessName" from prospect where id = p_prospect), '')) as n)
  select jsonb_build_object(
    'position', (select ord from cur),
    'total', (select count(*) from m),
    'prev', case when exists (select 1 from cur)
              then (select prospect_id from m where ord = (select ord from cur) - 1)
              else (select m.prospect_id from m, nm where (lower(m.business_name), m.prospect_id) < (nm.n, p_prospect) order by m.ord desc limit 1) end,
    'next', case when exists (select 1 from cur)
              then (select prospect_id from m where ord = (select ord from cur) + 1)
              else (select m.prospect_id from m, nm where (lower(m.business_name), m.prospect_id) > (nm.n, p_prospect) order by m.ord limit 1) end
  );
$$;

revoke all on function prospect_campaign_matches(uuid, text, text, text, timestamptz, timestamptz, boolean) from public, anon;
revoke all on function prospect_campaign_search(uuid, text, text, integer, integer, text, timestamptz, timestamptz, boolean) from public, anon;
revoke all on function prospect_campaign_neighbors(uuid, text, text, uuid, text, timestamptz, timestamptz, boolean) from public, anon;
grant execute on function prospect_campaign_matches(uuid, text, text, text, timestamptz, timestamptz, boolean) to authenticated;
grant execute on function prospect_campaign_search(uuid, text, text, integer, integer, text, timestamptz, timestamptz, boolean) to authenticated;
grant execute on function prospect_campaign_neighbors(uuid, text, text, uuid, text, timestamptz, timestamptz, boolean) to authenticated;

notify pgrst, 'reload schema';
