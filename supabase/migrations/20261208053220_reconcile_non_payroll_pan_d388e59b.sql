-- This notice had already received its two dated board decisions and its earlier HR approval.
-- Only this verified non-payroll notice may advance. Role changes and other pending notices are excluded.
do $repair$
declare
  notice public.pans;
begin
  select * into notice from public.pans p
  where p.id = 'd388e59b-dfbc-4ddb-91b1-6a86a5a7d6cd' and p.status = 'Pending Approval'
    and p.approval_completed_at is null and not coalesce((p.action_taken->>'salaryIncrease')::boolean, false)
    and private.pan_board_votes(p.routing_steps) >= 2
    and not exists (
      select 1 from jsonb_array_elements(p.routing_steps) s
      where s->>'role' is distinct from 'Board of Director' and s->>'status' is distinct from 'Approved'
    )
  for update;
  if found then
    notice := private.pan_apply_board_route(notice.id, notice.routing_steps, true);
    if notice.status <> 'Pending Employee' then raise exception 'Non-payroll PAN reconciliation did not complete.'; end if;
  end if;
end $repair$;
