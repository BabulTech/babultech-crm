-- Campaign page: live search across every field, a stable A–Z order, and the
-- previous / next prospect within the same status and search.
--
-- All three run with the caller's own access (security invoker), so campaign
-- and prospect rules still decide what anyone sees.

-- "All" counted the statuses in use rather than the prospects.
create or replace function prospect_campaign_stats(p_campaign uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'total', coalesce(sum(n), 0),
    'byStatus', coalesce(jsonb_object_agg(status, n) filter (where status is not null), '{}'::jsonb),
    'touched', coalesce(sum(n) filter (where status <> 'new'), 0)
  )
  from (select status, count(*) n from prospect_campaign_entry where "campaignId" = p_campaign group by status) s;
$$;

-- The campaign's entries matching a status and a search, A–Z by business name.
-- The search matches any part of the business name, region, tier, status (as
-- people read it), assignee, a phone (digits only, so spaces and + do not
-- matter), an email, or a contact person's name or email.
create or replace function prospect_campaign_matches(p_campaign uuid, p_status text, p_search text)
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
    cross join q
   where e."campaignId" = p_campaign
     and (nullif(p_status, '') is null or e.status = p_status)
     and (q.raw is null
       or p."businessName" ilike q.pat
       or p.region ilike q.pat
       or p."icpTier" ilike q.pat
       or u."fullName" ilike q.pat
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

-- One page of matches, with the total.
create or replace function prospect_campaign_search(p_campaign uuid, p_status text, p_search text, p_offset integer, p_limit integer)
returns table (entry_id uuid, total bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select m.entry_id, count(*) over ()
    from prospect_campaign_matches(p_campaign, p_status, p_search) m
   order by m.ord
  offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 200);
$$;

-- Where a prospect sits in that list, and its neighbours. When it no longer
-- matches (its status just changed), it is placed by name, so Next and
-- Previous still go to the right ones.
create or replace function prospect_campaign_neighbors(p_campaign uuid, p_status text, p_search text, p_prospect uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with m as materialized (select * from prospect_campaign_matches(p_campaign, p_status, p_search)),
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

revoke all on function prospect_campaign_matches(uuid, text, text) from public, anon;
revoke all on function prospect_campaign_search(uuid, text, text, integer, integer) from public, anon;
revoke all on function prospect_campaign_neighbors(uuid, text, text, uuid) from public, anon;
grant execute on function prospect_campaign_matches(uuid, text, text) to authenticated;
grant execute on function prospect_campaign_search(uuid, text, text, integer, integer) to authenticated;
grant execute on function prospect_campaign_neighbors(uuid, text, text, uuid) to authenticated;

notify pgrst, 'reload schema';
