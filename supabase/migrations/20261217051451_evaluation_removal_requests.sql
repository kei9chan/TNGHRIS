-- Deletion is per employee assignment. Retain the evaluation, responses and audit trail.
create table private.evaluation_removals (
 id uuid primary key default gen_random_uuid(),
 assignment_id uuid not null references public.evaluation_assignments(id) on delete restrict,
 requested_by uuid not null references public.hris_users(id),
 reviewer_id uuid not null references public.hris_users(id),
 requested_at timestamptz not null default now(),
 reason text not null check(length(btrim(reason)) between 3 and 1000),
 state text not null default 'pending' check(state in ('pending','approved','declined','direct')),
 decided_at timestamptz, decision_note text,
 check((state='pending')=(decided_at is null)),
 check((state='direct')=(requested_by=reviewer_id))
);
create unique index evaluation_removal_once on private.evaluation_removals(assignment_id) where state='pending';
create index evaluation_removal_reviewer on private.evaluation_removals(reviewer_id,state);
create index evaluation_removal_requester on private.evaluation_removals(requested_by,requested_at);
create index evaluation_removal_assignment on private.evaluation_removals(assignment_id);
alter table private.evaluation_removals enable row level security;
revoke all on private.evaluation_removals from public,anon,authenticated;

create function private.evaluation_hr_head() returns uuid
language sql stable security invoker set search_path='' as $$
 select (array_agg(u.id))[1] from public.hris_users u
 where u.employee_id='TNG-117' and lower(u.status)='active' and not coalesce(u.is_duplicate,false)
   and u.auth_user_id is not null and exists(select 1 from public.user_roles ur
     join public.roles r on r.id=ur.role_id and r.is_active
     where ur.user_id=u.id and ur.is_active and ur.role_id='HR Manager')
 having count(*)=1
$$;
revoke all on function private.evaluation_hr_head() from public,anon,authenticated;

create function private.evaluation_removal_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); head_id uuid:=private.evaluation_hr_head();
begin
 if auth.uid() is null or actor is null or (public.has_active_role('HR Staff') or public.has_active_role('HR Manager')) is not true
    or not exists(select from public.hris_users where id=actor and auth_user_id=auth.uid() and not coalesce(is_duplicate,false))
 then return jsonb_build_object('enabled',false,'head',false,'pending','[]'::jsonb); end if;
 return jsonb_build_object('enabled',head_id is not null,'head',coalesce(actor=head_id,false),
   'pending',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'evaluation',e.id,'employee',a.employee_id,
     'name',u.full_name,'title',e.name,'due',a.due_date,'requestedBy',h.full_name,'reason',m.reason,
     'requestedAt',m.requested_at,'complete',a.status='Completed' or e.status<>'InProgress' or a.completed_at is not null,
     'answers',(select count(*) from public.evaluation_submissions s
       where s.evaluation_id=e.id and s.subject_employee_id=a.employee_id))
     order by m.requested_at,m.id)
    from private.evaluation_removals m join public.evaluation_assignments a on a.id=m.assignment_id
    join public.evaluations e on e.id=a.evaluation_id join public.hris_users u on u.id=a.employee_id
    join public.hris_users h on h.id=m.requested_by
    where m.state='pending' and ((actor=head_id and m.reviewer_id=actor) or m.requested_by=actor)
      and public.can_access_hris_user(a.employee_id)),'[]'::jsonb));
end $$;

create function private.evaluation_removal(p_evaluation uuid,p_employee uuid,p_action text,p_reason text,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); head_id uuid; actor_email text; e public.evaluations;
 a public.evaluation_assignments; req private.evaluation_removals; note text:=nullif(btrim(p_reason),'');
 remaining uuid[]; result text; answers int;
begin
 if auth.uid() is null or actor is null or (public.has_active_role('HR Staff') or public.has_active_role('HR Manager')) is not true
    or not exists(select from public.hris_users where id=actor and auth_user_id=auth.uid() and not coalesce(is_duplicate,false))
    or public.can_access_hris_user(p_employee) is not true then
   raise exception 'HR access to this employee is required.' using errcode='42501';
 end if;
 head_id:=private.evaluation_hr_head();
 if head_id is null then raise exception 'The active HR Head assignment must be checked before proceeding.'; end if;
 if p_action is null or p_action not in ('request','delete','approve','decline')
    or (p_action='request')=(actor=head_id)
    or (p_action in ('approve','decline'))<>(p_request is not null) then
   raise exception 'Only the assigned HR Head can delete or decide a request.' using errcode='42501';
 end if;
 if length(note)>1000 or (p_action in ('request','delete') and coalesce(length(note),0)<3) then
   raise exception 'Enter a reason of 3 to 1,000 characters.' using errcode='22023';
 end if;

 -- One lock order for submissions from either entry point, including duplicate clicks.
 select * into e from public.evaluations where id=p_evaluation for update;
 select * into a from public.evaluation_assignments where evaluation_id=p_evaluation and employee_id=p_employee for update;
 if e.id is null or a.id is null then raise exception 'The review assignment was not found.';end if;
 select * into req from private.evaluation_removals where assignment_id=a.id and state='pending' for update;
 if p_request is not null and (req.id is distinct from p_request or req.reviewer_id is distinct from actor
    or req.requested_by=actor) then raise exception 'This request has changed. Refresh the list.' using errcode='40001';end if;
 if p_action<>'decline' and (e.status is distinct from 'InProgress' or a.status not in ('Pending','In Progress')
   or a.completed_at is not null or not coalesce(p_employee=any(e.target_employee_ids),false)) then
   raise exception 'Only open, unfinished reviews can be removed.' using errcode='22023';end if;
 if p_action='request' and req.id is not null then
   return jsonb_build_object('state','pending');
 end if;
 if p_action='delete' and req.id is not null then
   raise exception 'There is a pending request. Review it in Action Items.' using errcode='40001';end if;
 result:=case p_action when 'request' then 'pending' when 'delete' then 'direct'
          when 'approve' then 'approved' else 'declined' end;
 if p_request is null then
   insert into private.evaluation_removals(assignment_id,requested_by,reviewer_id,reason,state,decided_at)
   values(a.id,actor,head_id,note,result,case when result='direct' then now() end) returning * into req;
 else
   update private.evaluation_removals set state=result,decided_at=now(),decision_note=note where id=req.id returning * into req;
 end if;
 select count(*) into answers from public.evaluation_submissions where evaluation_id=e.id and subject_employee_id=p_employee;
 if result in ('approved','direct') then
   remaining:=array_remove(e.target_employee_ids,p_employee);
   update public.evaluation_assignments set status='Cancelled' where id=a.id;
   update public.evaluations set target_employee_ids=remaining,
     status=case when cardinality(remaining)=0 then 'Cancelled' else status end,
     updated_at=now() where id=e.id;
   update public.notifications n set is_read=true where n.related_entity_id=e.id::text
     and n.type='EVALUATION_ASSIGNED' and not n.is_read and not exists (
       select from public.evaluation_assignments x where x.evaluation_id=e.id and x.status not in ('Cancelled','Completed')
         and n.user_id=any(x.evaluator_user_ids::text[]));
 end if;
 select email into actor_email from public.hris_users where id=actor;
 insert into public.audit_logs(user_id,user_email,action,entity,entity_id,details)
 values(actor::text,actor_email,'UPDATE','Evaluation',e.id::text,jsonb_build_object(
  'operation','evaluation_removal','state',result,'request',req.id,'employee',p_employee,'assignment',a.id,
  'previousStatus',a.status,'requestedBy',req.requested_by,'reviewer',head_id,'reason',req.reason,
  'decision',req.decision_note,'responsesPreserved',answers)::text);
 return jsonb_build_object('state',result);
end $$;

-- Retired assignments must not be reopened by a late form submission.
create function private.protect_retired_evaluation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op<>'INSERT' then
   perform 1 from public.evaluation_assignments where evaluation_id=old.evaluation_id
     and employee_id=old.subject_employee_id for update;
   if exists(select from public.evaluation_assignments where evaluation_id=old.evaluation_id
     and employee_id=old.subject_employee_id and status='Cancelled') then raise exception 'Review has been removed.'; end if;
 end if;
 if tg_op<>'DELETE' then
   perform 1 from public.evaluation_assignments where evaluation_id=new.evaluation_id
     and employee_id=new.subject_employee_id for update;
   if exists(select from public.evaluation_assignments where evaluation_id=new.evaluation_id
     and employee_id=new.subject_employee_id and status='Cancelled') then raise exception 'Review has been removed.'; end if;
   return new;
 end if;
 return old;
end $$;
revoke all on function private.protect_retired_evaluation() from public,anon,authenticated;
create trigger protect_retired_evaluation before insert or update or delete on public.evaluation_submissions
 for each row execute function private.protect_retired_evaluation();

-- The application removes reviews only via the audited operation. Keep old URLs,
-- dashboards and assignment forms from resurfacing a retired cycle.
revoke delete on public.evaluations,public.evaluation_assignments from authenticated,anon;
create policy hide_retired_cycles on public.evaluations as restrictive for select to authenticated
 using (status is distinct from 'Cancelled');
create policy block_direct_evaluation_retirement on public.evaluations as restrictive for update to authenticated
 using (status is distinct from 'Cancelled') with check (status is distinct from 'Cancelled');
create policy block_direct_assignment_retirement on public.evaluation_assignments as restrictive for update to authenticated
 using (status is distinct from 'Cancelled') with check (status is distinct from 'Cancelled');

create function public.evaluation_removal_workspace() returns jsonb
language sql stable security invoker set search_path='' begin atomic
 select private.evaluation_removal_workspace();
end;
create function public.evaluation_removal(p_evaluation uuid,p_employee uuid,p_action text,p_reason text,p_request uuid default null)
returns jsonb language sql security invoker set search_path='' begin atomic
 select private.evaluation_removal(p_evaluation,p_employee,p_action,p_reason,p_request);
end;
revoke all on function private.evaluation_removal_workspace(),public.evaluation_removal_workspace(),
 private.evaluation_removal(uuid,uuid,text,text,uuid),public.evaluation_removal(uuid,uuid,text,text,uuid) from public,anon;
grant execute on function private.evaluation_removal_workspace(),public.evaluation_removal_workspace(),
 private.evaluation_removal(uuid,uuid,text,text,uuid),public.evaluation_removal(uuid,uuid,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
