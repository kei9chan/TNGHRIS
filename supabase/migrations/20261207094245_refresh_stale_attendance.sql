-- Match the unique non-duplicate employee used by the attendance importer.
do $patch$
declare f text:=pg_get_functiondef('private.payroll_attendance_import_changes(uuid,jsonb)'::regprocedure);
 needle text:='h.employee_id=x.value->>''employeeId'' and h.business_unit_id=s.business_unit_id';
begin
 if strpos(f,needle)=0 then raise exception 'Unexpected attendance snapshot lookup'; end if;
 execute replace(f,needle,needle||' and not coalesce(h.is_duplicate,false)');
end $patch$;

-- Add freshness to actionable reviews only, using the same snapshot as final approval.
do $patch$
declare f text:=pg_get_functiondef('public.get_actual_attendance_import_reviews(uuid,date,date)'::regprocedure);
 needle text:='jsonb_agg(r||jsonb_build_object(''payDecisions''';
begin
 if strpos(f,needle)=0 then raise exception 'Unexpected attendance review list'; end if;
 execute replace(f,needle,$new$jsonb_agg(r||jsonb_build_object('evidenceChanged',case when (r->>'canAct')::boolean then
   (select b.preview ? 'changes' and b.preview->'changes' is distinct from private.payroll_attendance_import_changes(b.scope_id,b.rows)
    from private.payroll_attendance_import_reviews b where b.id=(r->>'id')::uuid)
   else false end,'payDecisions'$new$);
end $patch$;

alter table private.payroll_attendance_import_reviews add column refreshed_from uuid unique
 references private.payroll_attendance_import_reviews(id);

create function public.refresh_actual_attendance_import(p_review uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.payroll_attendance_import_reviews; successor private.payroll_attendance_import_reviews;
 v jsonb; changes jsonb; issue text; target text;
begin
 select * into r from private.payroll_attendance_import_reviews where id=p_review for update;
 if auth.uid() is null or r.id is null or not private.actual_attendance_access(r.scope_id)
    or r.submitted_by=auth.uid() then raise exception 'An independent scoped reviewer is required.' using errcode='42501'; end if;
 if r.status='pending_bod' then
   if not public.has_active_role('Board of Director') or r.hr_approved_by=auth.uid() then
     raise exception 'An independent BOD reviewer is required.' using errcode='42501'; end if;
 elsif r.status='pending_hr_manager' then
   if not public.has_active_role('HR Manager') then raise exception 'HR Manager review is required.' using errcode='42501'; end if;
 else raise exception 'This batch has already been decided. Reopen the approval queue.'; end if;

 changes:=private.payroll_attendance_import_changes(r.scope_id,r.rows);
 if not (r.preview ? 'changes') or r.preview->'changes'=changes then
   raise exception 'This batch already has current evidence. Reopen it to review.'; end if;
 v:=private.import_actual_attendance_core(r.scope_id,r.date_from,r.date_to,r.filename,r.rows,false);
 issue:=v#>>'{errors,0,message}';
 if coalesce(jsonb_array_length(v->'errors'),0)>0 then
   raise exception 'Return the file for correction. %',coalesce(issue,'The current attendance preview contains errors.'); end if;
 if coalesce((v->>'alreadyImported')::boolean,false) or coalesce((v->>'ready')::integer,0)=0 then
   raise exception 'No eligible fixes remain. Return the batch for correction.'; end if;
 target:=case when r.status='pending_bod' and r.hr_approved_by is null then 'pending_bod' else 'pending_hr_manager' end;

 update private.payroll_attendance_import_reviews set status='returned',decided_by=auth.uid(),decided_at=now(),
   decision_note='Attendance evidence changed. A fresh review was opened from the saved file.' where id=r.id;
 insert into private.payroll_attendance_import_reviews(scope_id,date_from,date_to,filename,rows,fingerprint,
   proposed_rules,rule_reference,preview,status,submitted_by,source_bytes,source_md5,refreshed_from)
 values(r.scope_id,r.date_from,r.date_to,r.filename,r.rows,r.fingerprint,r.proposed_rules,r.rule_reference,
   v||jsonb_build_object('changes',changes),target,r.submitted_by,r.source_bytes,r.source_md5,r.id) returning * into successor;
 insert into private.payroll_attendance_pay_requests(review_id,employee_id,work_date,kind,request_id,requested_quantity)
 select successor.id,employee_id,work_date,kind,request_id,requested_quantity
 from private.payroll_attendance_pay_requests where review_id=r.id;
 insert into private.payroll_attendance_import_review_audit(review_id,actor_id,action,note) values
 (r.id,auth.uid(),'refresh:returned','Replaced by '||successor.id),
 (successor.id,auth.uid(),'refresh:'||target,'Refreshed from '||r.id);
 return jsonb_build_object('status',target,'reviewId',successor.id);
end $$;
revoke all on function public.refresh_actual_attendance_import(uuid) from public,anon;
grant execute on function public.refresh_actual_attendance_import(uuid) to authenticated;
notify pgrst,'reload schema';
