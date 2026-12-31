-- Only privileged provisioning can opt in a rule. No roster, unit or recipient data is seeded.
-- Older installations may have the role checker without the unit lead helper.
do $setup$
begin
 if to_regprocedure('operations_private.unit_lead(uuid,uuid)') is null then
  execute $ddl$create function operations_private.unit_lead(p_actor uuid,p_unit uuid)
    returns boolean language sql stable set search_path='' as $body$
 select p_unit is not null and (
   operations_private.role_unit(p_actor,p_unit,array['Business Unit Manager','GeneralManager','Operations Director'])
   or (
     operations_private.role_unit(p_actor,p_unit,array['Manager'])
     and exists(select 1 from public.hris_users h where h.id=p_actor
       and lower(h.status)='active' and lower(trim(h.position))='operations director')
   )
 );
$body$$ddl$;
  revoke all on function operations_private.unit_lead(uuid,uuid) from public,anon,authenticated;
 end if;
end $setup$;

create table operations_private.department_edge_rules (
 rule_id uuid primary key references public.ops_rules(id) on delete cascade,
 unit_id uuid not null references public.business_units(id),
 department_id uuid not null references public.departments(id),
 recipient uuid not null references public.hris_users(id),
 edge text not null check(edge in ('first','last','fixed')),
 created_at timestamptz not null default now()
);
alter table operations_private.department_edge_rules enable row level security;
revoke all on operations_private.department_edge_rules from public, anon, authenticated;

create function operations_private.department_edge_window(c jsonb,d date,u uuid,edge text)
returns jsonb language plpgsql stable set search_path='' as $f$
declare s timestamptz; f timestamptz; span interval:=interval '2 hours';
begin
 if edge='fixed' then return operations_private.rule_window(c,d,u);end if;
 with shifts as (
   select (d+(e->>'start')::time) at time zone 'Asia/Manila' a,
   (d+coalesce((e->>'endDayOffset')::int,case when (e->>'end')::time<=(e->>'start')::time then 1 else 0 end)+(e->>'end')::time) at time zone 'Asia/Manila' b
   from operations_private.rule_people(u,c) h
   cross join lateral (select p.snapshot from public.payroll_schedule_publications p
      where p.employee_id=h.id and p.business_unit_id=u and d between p.effective_from and p.effective_to
      and (not p.approval_required or exists(select from public.payroll_schedule_overrides x where x.publication_id=p.id and x.decision='approve'))
      order by p.published_at desc,p.version desc limit 1) pub
   cross join lateral jsonb_array_elements(pub.snapshot) e
   where e->>'date'=d::text and e->>'kind'='work' and not coalesce((e->>'flexible')::bool,false)
   and nullif(e->>'start','') is not null and nullif(e->>'end','') is not null
 )
 select a,b into s,f from shifts where b>a
 order by case when edge='first' then a end asc,case when edge='last' then b end desc,b-a desc limit 1;
 if s is null then return operations_private.rule_window(c,d,u);end if;
 if edge='first' then f:=least(f,s+span);else s:=greatest(s,f-span);end if;
 return jsonb_build_object('start',s,'end',f,'due',f);
end $f$;
revoke all on function operations_private.department_edge_window(jsonb,date,uuid,text) from public,anon,authenticated;

create function operations_private.department_edge_followup(oid_ uuid,at_ timestamptz)
returns void language plpgsql set search_path='' as $f$
declare o public.ops_occurrences; who uuid; rid uuid;begin
 select * into o from public.ops_occurrences where id=oid_;
 if o.status in ('Cancelled','Skipped') then return; end if;
 select e.recipient into who from operations_private.department_edge_rules e where e.rule_id=o.rule_id and e.unit_id=o.business_unit_id;
 if who is null then return;end if;
 if o.owner_id is not null and o.shared_run_id is not null then
   update operations_private.checklist_cases c set owner_id=o.owner_id, due_at=o.due_at,
     shift_end=operations_private.checklist_shift_end(o.owner_id,o.business_unit_id,o.operating_date,o.due_at,o.window_end)
     where c.work_id=o.shared_run_id and c.submitted_at is null and not c.cancelled and not c.test and c.discarded_at is null and c.decision is null
     and (c.owner_id,c.due_at) is distinct from (o.owner_id,o.due_at);
 end if;
 if at_<o.window_start or not operations_private.member(who,o.business_unit_id) or not operations_private.unit_lead(who,o.business_unit_id) then return;end if;
 if o.status='Open' and not exists(select from public.ops_occurrence_staff s join public.ops_assignments a on a.id=s.assignment_id where s.occurrence_id=o.id and s.active and a.status<>'Cancelled') then
   perform operations_private.review_notice(who,'edge-gap:'||o.id,o.title||' ('||o.operating_date||') has no eligible scheduled team. Please review coverage.','/operations?view=Coverage');
 elsif at_>o.due_at then
   select r.id into rid from operations_private.reviews r join public.ops_checklist_runs cr on cr.id=r.run_id
    where r.run_id=o.shared_run_id and r.state<>'Cancelled' and (cr.submitted_at is null or cr.submitted_at>o.due_at)
    and exists(select from public.ops_assignments a where a.checklist_run_id=r.run_id and a.status<>'Cancelled')
    and not exists(select from operations_private.checklist_cases c where c.work_id=r.run_id and (c.cancelled or c.test or c.discarded_at is not null));
   if rid is not null then
     -- Share the standard review worker's deduplication key.
     perform operations_private.review_notice(who,'work-overdue:'||rid,o.title||' ('||o.operating_date||') missed its '||to_char(o.due_at at time zone 'Asia/Manila','HH24:MI')||' deadline. Review the assigned team.','/operations?view=Review&review='||rid);
   end if;
 end if;
end $f$;
revoke all on function operations_private.department_edge_followup(uuid,timestamptz) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION operations_private.reconcile(p_occ uuid, p_now timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.ops_occurrences;r public.ops_rules;rv public.ops_rule_versions;w jsonb;p record;av jsonb;ids uuid[]:='{}';preferred uuid;did_start bool; edge_mode text;begin
 select * into o from public.ops_occurrences where id=p_occ for update;select * into r from public.ops_rules where id=o.rule_id;
 if r.config ? 'department_edge' then
   select e.edge into edge_mode from operations_private.department_edge_rules e
   where e.rule_id=r.id and e.unit_id=o.business_unit_id and e.department_id::text=r.config->>'department_id'
   and r.config->>'execution'='shared' and r.config->>'mode'='shift';
   if edge_mode is not null and (o.status<>'Open' or (o.due_at<=p_now and o.shared_run_id is not null)) then
     if o.status='Open' and o.coverage<>'Completed' then perform operations_private.evaluate_occurrence(o.id,p_now);end if;
     perform operations_private.department_edge_followup(o.id,p_now);return;
   end if;
 end if;
 if o.status<>'Open' then return;end if;perform 1 from public.ops_checklist_runs z where z.id in(select checklist_run_id from public.ops_assignments where occurrence_id=o.id) order by z.id for update;did_start:=operations_private.started(o.id);
 -- Once a rule is paused, future generation stops; existing assignments remain actionable.
 if not did_start and not o.override and r.status='Active' and o.asset_context is null then
 select * into rv from public.ops_rule_versions where rule_id=r.id and revision=r.revision;
 if not operations_private.recurrence_due(r.config,o.operating_date) then
 for p in select employee_id id from public.ops_occurrence_staff where occurrence_id=o.id and active loop perform operations_private.remove_staff(o.id,p.id,'Recurrence changed before execution');end loop;
 update public.ops_occurrences set status='Skipped',coverage='Skipped',coverage_reason='Recurrence changed before execution',revision=revision+1 where id=o.id;perform operations_private.auto_audit(r.id,o.id,'Occurrence skipped',jsonb_build_object('reason','Recurrence changed'),true);return;end if;
 -- Existing frozen executions are never rewritten; template changes apply to newly generated dates.
 w:=case when edge_mode is null then operations_private.rule_window(r.config,o.operating_date,r.business_unit_id)
 else operations_private.department_edge_window(r.config,o.operating_date,r.business_unit_id,edge_mode) end;
 update public.ops_occurrences set window_start=(w->>'start')::timestamptz,window_end=(w->>'end')::timestamptz,due_at=(w->>'due')::timestamptz,config=r.config||jsonb_build_object('execution',o.config->>'execution')||case when w ? 'warning' then jsonb_build_object('timing_warning',w->>'warning') else '{}'::jsonb end,rule_version_id=rv.id where id=o.id returning * into o;
 update public.ops_assignments set due_at=o.due_at,updated_at=p_now,revision=revision+1 where occurrence_id=o.id and due_at is distinct from o.due_at;
 end if;
 if edge_mode is not null and o.due_at<=p_now then
   perform operations_private.evaluate_occurrence(o.id,p_now);
   perform operations_private.department_edge_followup(o.id,p_now);return;
 end if;
 for p in select * from operations_private.rule_people(o.business_unit_id,o.config) loop
 av:=case when edge_mode is null then operations_private.availability(p.id,o.business_unit_id,o.operating_date,o.window_start,o.window_end,p_now)
 else operations_private.availability_before_events(p.id,o.business_unit_id,o.operating_date,o.window_start,o.window_end,least(p_now,o.window_start-interval '1 second')) end;
 if o.config->>'mode'='fixed' or (av->>'eligible')::bool then ids:=array_append(ids,p.id);end if;end loop;
 if not did_start and not o.override then
 for p in select employee_id id from public.ops_occurrence_staff where occurrence_id=o.id and active and not(employee_id=any(ids)) loop perform operations_private.remove_staff(o.id,p.id,'Published staffing changed before execution');perform operations_private.auto_audit(r.id,o.id,'Staff removed',jsonb_build_object('employee_id',p.id,'reason','Published staffing changed'),true);end loop;
 -- An entirely replaced team needs a fresh review, never a cancelled run.
 if edge_mode is not null and o.shared_run_id is not null and not exists(select from public.ops_occurrence_staff where occurrence_id=o.id and active) then
   update public.ops_occurrences set shared_run_id=null where id=o.id;
 end if;
 foreach preferred in array ids loop if not exists(select 1 from public.ops_occurrence_staff where occurrence_id=o.id and employee_id=preferred and active) then perform operations_private.add_staff(o.id,preferred);perform operations_private.auto_audit(r.id,o.id,'Staff assigned',jsonb_build_object('employee_id',preferred),true);end if;end loop;
 preferred:=nullif(o.config->>'preferred_owner','')::uuid;
 if o.owner_id is null or not(o.owner_id=any(ids)) then
 if preferred=any(ids) then null;
 elsif coalesce((o.config->>'auto_backup')::bool,false) then select x::uuid into preferred from jsonb_array_elements_text(o.config->'backup_ids') with ordinality z(x,n) where x::uuid=any(ids) order by n limit 1;
 else preferred:=null;end if;
 if preferred is null and o.due_at>=p_now and exists(select from public.ops_template_versions v join public.ops_templates t on t.id=v.template_id where v.id=o.template_version_id and t.kind='checklist') then select id into preferred from unnest(ids) id order by id limit 1;end if;
 if preferred is distinct from o.owner_id then update public.ops_occurrences set owner_id=preferred,revision=revision+1 where id=o.id;perform operations_private.auto_audit(r.id,o.id,'Owner selected',jsonb_build_object('from',o.owner_id,'to',preferred),true);end if;end if;end if;
 perform operations_private.evaluate_occurrence(o.id,p_now);
 if edge_mode is not null then perform operations_private.department_edge_followup(o.id,p_now);end if;
end $function$
;
