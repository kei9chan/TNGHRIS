-- The same trigger also runs on request tables without a manpower approval stage.
CREATE OR REPLACE FUNCTION public.guard_workflow_status_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  workflow_key text := tg_argv[0];
  requested_action text;
  old_status text := lower(coalesce(old.status::text, ''));
  new_status text := lower(coalesce(new.status::text, ''));
  canonical_time_approval_context text := coalesce(
    current_setting('app.time_request_approval_context', true),
    ''
  );
  expected_time_approval_context text;
begin
  if new.status::text is not distinct from old.status::text then return new; end if;

  expected_time_approval_context := format(
    '%s:%s:%s',
    lower(workflow_key),
    new.id,
    public.current_hris_user_id()
  );

  if lower(workflow_key) in ('leave', 'wfh', 'overtime')
     and canonical_time_approval_context = expected_time_approval_context then
    return new;
  end if;

  if lower(workflow_key)='manpower'
    and current_setting('app.manpower_approval_context',true)=format('%s:%s',new.id,public.current_hris_user_id())
    and exists(select 1 from public.manpower_request_approval_assignments a
      where a.request_id=new.id and a.approver_user_id=public.current_hris_user_id()
      and a.approval_stage=(to_jsonb(old)->>'approval_stage')
      and lower(a.status)=new_status and a.decided_at is not null) then
    return new;
  end if;
  requested_action := case
    when old_status in ('draft', 'wfh_pending_submission')
      and new_status in (
        'submitted',
        'pending',
        'pendinggm',
        'wfh_pending_dept_head_approval',
        'wfh_pending_gm_approval'
      ) then 'submit'
    when new_status in ('approved', 'wfh_approved', 'wfh_for_timekeeping') then 'approve'
    when new_status in ('rejected', 'wfh_rejected') then 'reject'
    when new_status in ('cancelled', 'canceled') then 'cancel'
    when new_status in ('finalized', 'completed') then 'finalize'
    when new_status in ('pending', 'submitted', 'wfh_pending_submission') then 'submit'
    else 'review'
  end;

  if not public.has_workflow_permission(workflow_key, requested_action) then
    raise exception 'Workflow action % is not authorized for %.', requested_action, workflow_key using errcode = '42501';
  end if;
  return new;
end;
$function$;
