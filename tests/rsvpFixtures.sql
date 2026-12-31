-- Integration fixture. Run with tests/rsvpDatabase.mjs in an isolated PostgreSQL database.
create schema rsvp_test;
create table rsvp_test.business_units(id uuid primary key default gen_random_uuid(),name text);
create table rsvp_test.hris_users(id uuid primary key default gen_random_uuid(), full_name text, first_name text, last_name text,
 role text, status text default 'Active',is_duplicate bool default false,business_unit_id uuid,employee_id text);
create table rsvp_test.user_roles(user_id uuid,role_id uuid,is_active bool,scope_type text);
create table rsvp_test.roles(id uuid,is_active bool);
create table rsvp_test.resources(id text,is_active bool);
create table rsvp_test.role_permissions(role_id uuid,resource_id text,permissions text[]);
create table rsvp_test.accounts(user_id uuid,chat_id bigint);
create table rsvp_test.notifications(id uuid primary key default gen_random_uuid(),user_id text,type text,title text,message text,
 link text,related_entity_id text,dedupe_key text,unique(user_id,dedupe_key));
create table rsvp_test.jobs(id uuid primary key default gen_random_uuid(),user_id uuid,entity_id uuid,chat_id bigint,event_key text,
 category text,path text,payload jsonb,state text default 'pending',created_at timestamptz default now());
create table rsvp_test.nonces(nonce uuid primary key);
create table rsvp_test.decrypted_secrets(name text,decrypted_secret text);
insert into rsvp_test.decrypted_secrets values('tng_phone_push_signing','fixture-only');
create function rsvp_test.current_hris_user_id() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
create function rsvp_test.alert_mode(uid uuid) returns text language sql as $$select case when full_name='Restricted' then 'approvals' else 'all' end from rsvp_test.hris_users where id=uid$$;
create function rsvp_test.mock_queue() returns trigger language plpgsql as $$
begin
 insert into rsvp_test.jobs(user_id,chat_id,event_key,category)
 select user_id,chat_id,'notification:'||new.id,'announcement' from rsvp_test.accounts
 where user_id::text=new.user_id and rsvp_test.alert_mode(user_id)='all';
 return new;
end $$;
create trigger fake after insert on rsvp_test.notifications for each row execute function rsvp_test.mock_queue();
