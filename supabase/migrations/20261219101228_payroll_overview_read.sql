-- The workspace reader was installed with a string body. Resolving a
-- private name at call time required schema usage the caller does not have.
-- Bind the same call at definition time and keep invoker rights, existing
-- function ACLs, and every scope and employee check in the original reader.
set local lock_timeout = '3s';
create or replace function public.get_payroll_workspace_approvals(
  p_scope uuid, p_from date default null, p_to date default null, p_offset integer default 0
) returns jsonb
language sql stable security invoker set search_path = ''
return private.payroll_workspace_approvals(p_scope,p_from,p_to,p_offset);
