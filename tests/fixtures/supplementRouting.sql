alter table public.hris_users add column auth_user_id uuid default gen_random_uuid();
create table public.notifications(id uuid primary key default gen_random_uuid(),user_id text,type text,title text,message text,link text,dedupe_key text,unique(user_id,dedupe_key));
create function private.loan_role(uuid,text) returns uuid language sql stable as $$select case $2 when 'hr' then '00000000-0000-4000-8000-000000000007'::uuid when 'finance' then '00000000-0000-4000-8000-000000000008'::uuid end$$;
create function private.workflow_user_has_role(uuid,text) returns boolean language sql stable as $$select $1=private.loan_role(null,'finance') and $2='Finance Staff'$$;
