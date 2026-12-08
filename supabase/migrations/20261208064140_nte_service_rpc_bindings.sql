-- Bind the three public entry points when the migration runs. Callers only need EXECUTE.
create or replace function public.get_nte_service_worklist() returns jsonb
language sql stable security invoker set search_path='' return private.nte_service_worklist();

create or replace function public.manage_nte_service(p_command uuid,p_action text,p_cases jsonb,p_assignee uuid default null,p_telegram boolean default true)
returns jsonb language sql security invoker set search_path=''
return private.manage_nte_service(p_command,p_action,p_cases,p_assignee,p_telegram);

create or replace function public.get_nte_personal_service_tasks() returns jsonb
language sql stable security invoker set search_path=''
return (select coalesce(jsonb_agg(c),'[]'::jsonb) from jsonb_array_elements(private.nte_service_worklist()->'cases') c
  where (c->>'canRecord')::boolean and c->>'receivedAt' is null);
notify pgrst,'reload schema';
