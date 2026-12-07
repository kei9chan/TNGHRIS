create function public.get_pending_attendance_fix_batches()
returns table(id uuid,scope_id uuid,business_unit_id uuid,scope_name text,date_from date,date_to date,
 filename text,eligible integer,status text,submitted_at timestamptz)
language sql stable security definer set search_path='' as $$
 select r.id,r.scope_id,s.business_unit_id,s.name,r.date_from,r.date_to,r.filename,
        coalesce((r.preview->>'ready')::integer,0),r.status,r.submitted_at
 from private.payroll_attendance_import_reviews r
 join public.payroll_access_scopes s on s.id=r.scope_id
 where auth.uid() is not null and r.submitted_by<>auth.uid()
   and ((r.status='pending_hr_manager' and public.has_active_role('HR Manager'))
     or (r.status='pending_bod' and public.has_active_role('Board of Director')
       and r.hr_approved_by is distinct from auth.uid()))
   and private.actual_attendance_access(r.scope_id)
 order by r.submitted_at,r.id
$$;
revoke all on function public.get_pending_attendance_fix_batches() from public,anon;
grant execute on function public.get_pending_attendance_fix_batches() to authenticated;
