-- Reuse existing codes and primary keys so older case links, workflow triggers
-- and approval checks keep working. No updates to incidents, notices or decisions.
insert into public.pipeline_stages as s(code,name,sort_order,is_locked) values
 ('ir-review','Incident Report',1,true),
 ('nte-for-approval','NTE for Approval',2,true),
 ('nte-sent','NTE Served',3,true),
 ('hr-review-response','HR Review (Response)',4,true),
 ('scheduled-hearing','Scheduled Hearing',5,true),
 ('bod-gm-approval','BOD/GM Approval',6,true),
 ('nod-drafted-on-hold','NOD Drafted (On Hold)',7,true),
 ('pending-resolution','Pending Resolution',8,true),
 ('resolution','Resolution Acknowledgement',9,true),
 ('closed','Closed',10,true)
on conflict(code) do update set name=excluded.name,sort_order=excluded.sort_order,is_locked=excluded.is_locked,
 updated_at=now() where (s.name,s.sort_order,s.is_locked) is distinct from (excluded.name,excluded.sort_order,excluded.is_locked);

-- Keep the existing assignment checks and action handlers as the only NTE
-- authority. Read incident headings with the caller's own policies. Pre-notice
-- reports are separate from notice actions and never enter the reminder job.
create or replace function public.nte_monitor(p_action text default 'list',p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 data jsonb;
 mode_name text;
 actor uuid;
 pending jsonb;
 headings jsonb;
begin
 if p_action is distinct from 'list' and p_action is distinct from 'pipeline' then
   return nte_watch.api(p_action,p_data);
 end if;
 data:=nte_watch.api('list',p_data);
 mode_name:=data->>'mode';
 if mode_name is null or mode_name not in ('head','board','staff') then return data; end if;
 actor:=(data->>'who')::uuid;
 -- Include only visible case state in the compact Kanban lookup. Never include
 -- staff notes, file paths, instructions, contact information or evidence.
 if p_action='pipeline' then
   select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
     'id',v->>'id','status',v->>'status','stage',v->>'stage','served',v->>'served',
     'receipt_recorded_at',v->>'receipt_recorded_at','reply',v->>'reply','window_closed',v->>'window_closed',
     'ready',v->>'ready','prepared',v->>'prepared','nod_status',v->>'nod_status',
     'decision_sent',v->>'decision_sent','delivered',v->>'delivered','personal',v->'personal',
     'limited',v->'limited','owner',v->>'owner','hr',v->>'hr'
   ))),'[]') into headings from jsonb_array_elements(data->'cases') v;
   return jsonb_build_object('mode',mode_name,'who',actor,'cases',headings);
 end if;

 -- A report with no NTE counts once. After partial issuance, include only
 -- remaining employees, and only if every linked notice is visible. Never
 -- infer another employee's progress from a filtered-out notice.
 with eligible as materialized (
   select i.id,i.case_number,i.business_unit_id,i.business_unit_name,i.created_at,i.status::text status,
          i.assigned_to_id,i.assigned_to_name,i.involved_employee_ids,i.nte_ids,i.nte_processing_complete,i.sla_deadline
   from public.incident_reports i
   where not coalesce(actor=any(i.involved_employee_ids),false)
     and ((mode_name='staff' and i.assigned_to_id=actor and coalesce(cardinality(i.nte_ids),0)=0)
       or (mode_name in ('head','board') and exists(
         select from jsonb_array_elements(case when jsonb_typeof(data->'units')='array' then data->'units' else '[]'::jsonb end) u where u->>'id'=i.business_unit_id::text)))
     and (coalesce(cardinality(i.nte_ids),0)=0 or
         (mode_name<>'staff' and not coalesce(i.nte_processing_complete,false)))
 ), coverage as (
   select n.incident_report_id id,array_agg(n.id) ids,array_agg(distinct n.recipient_employee_id) filter(where n.status::text<>'Rejected') covered
   from public.ntes n join eligible e on e.id=n.incident_report_id group by n.incident_report_id
 ), remaining as (
   select e.*,null::integer slot from eligible e left join coverage a using(id)
    where a.id is null and coalesce(cardinality(e.nte_ids),0)=0
   union all
   select e.*,r.slot::integer from eligible e join coverage a using(id)
     cross join lateral unnest(e.involved_employee_ids) with ordinality as r(person,slot)
    -- A rejected notice is history. The incident returns for revision until
    -- there is a replacement or the report is resolved.
    where mode_name<>'staff' and not coalesce(e.nte_processing_complete,false)
      and coalesce(e.nte_ids,'{}') <@ a.ids and not coalesce(r.person=any(a.covered),false)
      and e.status not in ('Closed','Rejected','Converted','NoAction')
 )
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',id,'number',case_number,'slot',slot,'status',status,'created',created_at,'deadline',sla_deadline,
    'owner',assigned_to_name,'handler',assigned_to_id,'bu',business_unit_id,'unit',business_unit_name
 )) order by created_at nulls last,id,slot),'[]') into pending from remaining;
 return data||jsonb_build_object('incidents',pending);
end $$;
revoke all on function public.nte_monitor(text,jsonb) from public,anon;
grant execute on function public.nte_monitor(text,jsonb) to authenticated;
notify pgrst,'reload schema';
