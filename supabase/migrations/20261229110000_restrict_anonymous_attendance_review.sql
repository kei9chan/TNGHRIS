-- Restrict the older attendance review signature to signed-in callers.
-- Keep existing grants to authenticated and service_role unchanged.
revoke execute on function public.review_attendance_issue(uuid,text,text,integer) from public,anon;
