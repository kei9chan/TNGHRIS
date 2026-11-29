-- Private Telegram identities, one-time account links and delivery queue.
create schema telegram_private;
revoke all on schema telegram_private from public, anon, authenticated;
create table telegram_private.accounts (
 user_id uuid primary key references public.hris_users(id) on delete cascade,
 chat_id bigint not null unique check(chat_id>0), username text, connected_at timestamptz not null default now()
);
create table telegram_private.links (
 user_id uuid primary key references public.hris_users(id) on delete cascade,
 token_hash text not null unique, expires_at timestamptz not null
);
create table telegram_private.jobs (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.hris_users(id) on delete cascade,
 chat_id bigint not null, notification_id uuid references public.notifications(id) on delete cascade,
 kind text not null check(kind in('notification','test')), state text not null default 'pending',
 attempts integer not null default 0, next_at timestamptz not null default now(),
 lease uuid, lease_until timestamptz, created_at timestamptz not null default now(), sent_at timestamptz,
 unique(notification_id)
);
create index telegram_jobs_pending on telegram_private.jobs(next_at) where state in('pending','sending');
create index telegram_jobs_user on telegram_private.jobs(user_id,created_at);
create table telegram_private.nonces(nonce uuid primary key,created_at timestamptz not null default now());
alter table telegram_private.accounts enable row level security;
alter table telegram_private.links enable row level security;
alter table telegram_private.jobs enable row level security;
alter table telegram_private.nonces enable row level security;
revoke all on all tables in schema telegram_private from public,anon,authenticated;

create function telegram_private.actor() returns uuid language plpgsql stable security definer set search_path='' as $$
declare a uuid:=public.current_hris_user_id();begin
 if auth.uid() is null or a is null or not exists(select 1 from public.hris_users where id=a and lower(status)='active') then raise exception 'Active HRIS sign-in required' using errcode='42501'; end if;
 return a;
end$$;
create function public.telegram_account(p_action text default 'status') returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor(); token text; j uuid; result jsonb;begin
 perform pg_advisory_xact_lock(hashtextextended(a::text,8));
 if p_action='status' then
 select jsonb_build_object('connected',true,'username',username,'connected_at',connected_at) into result from telegram_private.accounts where user_id=a;
 return coalesce(result,'{"connected":false}'::jsonb);
 elsif p_action='link' then
 token:=encode(extensions.gen_random_bytes(24),'hex');
 insert into telegram_private.links(user_id,token_hash,expires_at) values(a,encode(extensions.digest(token,'sha256'),'hex'),now()+interval '10 minutes')
 on conflict(user_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
 return jsonb_build_object('url','https://t.me/TNGHRIS_BOT?start='||token);
 elsif p_action='disconnect' then
 delete from telegram_private.links where user_id=a;
 delete from telegram_private.accounts where user_id=a;
 update telegram_private.jobs set state='cancelled' where user_id=a and state in('pending','sending');
 return '{"connected":false}'::jsonb;
 elsif p_action='test' then
 if exists(select 1 from telegram_private.jobs where user_id=a and kind='test' and created_at>now()-interval '30 seconds') then raise exception 'Please wait 30 seconds before testing again';end if;
 insert into telegram_private.jobs(user_id,chat_id,kind) select a,chat_id,'test' from telegram_private.accounts where user_id=a returning id into j;
 if j is null then raise exception 'Connect Telegram first';end if;
 return jsonb_build_object('job_id',j);
 end if;
 raise exception 'Unsupported action';
end$$;

-- Reuse the existing server-to-database signing credential with a distinct action namespace.
create function public.telegram_worker(p_timestamp bigint,p_nonce uuid,p_action text,p_payload text,p_signature text) returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text; expected text; args jsonb; a uuid; item jsonb; result jsonb:='[]'; j telegram_private.jobs; lease_id uuid;begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';
 if p_timestamp is null or p_nonce is null or p_action is null or p_payload is null or secret is null or abs(extract(epoch from clock_timestamp())-p_timestamp)>120 or length(p_payload)>65536 then raise exception 'Unauthorized' using errcode='42501';end if;
 expected:=encode(extensions.hmac(convert_to(p_timestamp::text||E'\n'||p_nonce::text||E'\ntelegram:'||p_action||E'\n'||p_payload,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 if p_signature is null or p_signature<>expected then raise exception 'Unauthorized' using errcode='42501';end if;
 insert into telegram_private.nonces(nonce) values(p_nonce) on conflict do nothing;
 if not found then raise exception 'Already processed' using errcode='42501';end if;
 args:=p_payload::jsonb;
 if p_action='connect' then
 if (args->>'chat_id')::bigint<=0 or coalesce(args->>'token','') !~ '^[a-f0-9]{48}$' then return '{"connected":false}'::jsonb;end if;
 select user_id into a from telegram_private.links where token_hash=encode(extensions.digest(args->>'token','sha256'),'hex') and expires_at>now();
 if a is null then return '{"connected":false}'::jsonb;end if;
 perform pg_advisory_xact_lock(hashtextextended(a::text,8));
 delete from telegram_private.links where user_id=a and token_hash=encode(extensions.digest(args->>'token','sha256'),'hex') and expires_at>now();
 if not found or not exists(select 1 from public.hris_users where id=a and lower(status)='active') then return '{"connected":false}'::jsonb;end if;
 if exists(select 1 from telegram_private.accounts where chat_id=(args->>'chat_id')::bigint and user_id<>a) then return '{"connected":false}'::jsonb;end if;
 update telegram_private.jobs set state='cancelled' where user_id=a and state in('pending','sending');
 insert into telegram_private.accounts(user_id,chat_id,username) values(a,(args->>'chat_id')::bigint,left(args->>'username',64))
 on conflict(user_id) do update set chat_id=excluded.chat_id,username=excluded.username,connected_at=now();
 return '{"connected":true}'::jsonb;
 elsif p_action='claim' then
 update telegram_private.jobs set state='cancelled' where state in('pending','sending') and (created_at<now()-interval '24 hours' or attempts>=5);
 for j in select q.* from telegram_private.jobs q join telegram_private.accounts c on c.user_id=q.user_id and c.chat_id=q.chat_id join public.hris_users u on u.id=q.user_id
 where lower(u.status)='active' and (q.state='pending' or (q.state='sending' and q.lease_until<now())) and q.next_at<=now()
 and (args->>'job_id' is null or q.id=(args->>'job_id')::uuid)
 order by q.created_at limit 5 for update of q skip locked loop
 lease_id:=gen_random_uuid();
 update telegram_private.jobs set state='sending',attempts=attempts+1,lease=lease_id,lease_until=now()+interval '2 minutes' where id=j.id;
 result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'lease',lease_id,'chat_id',j.chat_id::text,'kind',j.kind));
 end loop;
 return result;
 elsif p_action='finish' then
 for item in select * from jsonb_array_elements(args->'results') loop
 select * into j from telegram_private.jobs where id=(item->>'id')::uuid and lease=(item->>'lease')::uuid and state='sending' for update;
 if not found then continue;end if;
 if item->>'status'='blocked' then
 delete from telegram_private.accounts where user_id=j.user_id and chat_id=j.chat_id;
 update telegram_private.jobs set state='cancelled' where user_id=j.user_id and chat_id=j.chat_id and state in('pending','sending');
 else
 update telegram_private.jobs set state=case when item->>'status'='sent' then 'sent' when attempts>=5 then 'failed' else 'pending' end,
 sent_at=case when item->>'status'='sent' then now() else null end, next_at=now()+interval '5 minutes',lease_until=null where id=j.id;
 end if;
 end loop;
 return '{"ok":true}'::jsonb;
 elsif p_action='dispatch' then return '{"ok":true}'::jsonb;
 end if;
 raise exception 'Unsupported action';
end$$;
create function telegram_private.queue_notification() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into telegram_private.jobs(user_id,chat_id,notification_id,kind)
 select c.user_id,c.chat_id,new.id,'notification' from telegram_private.accounts c join public.hris_users u on u.id=c.user_id where c.user_id::text=new.user_id::text and lower(u.status)='active';
 return new;
end$$;
create trigger telegram_queue after insert on public.notifications for each row execute function telegram_private.queue_notification();
create function telegram_private.dispatch_tick() returns void language plpgsql security definer set search_path='' as $$
declare secret text;t bigint:=floor(extract(epoch from clock_timestamp()));n uuid:=gen_random_uuid();s text;begin
 delete from telegram_private.nonces where created_at<now()-interval '10 minutes';
 delete from telegram_private.links where expires_at<now();
 delete from telegram_private.jobs where created_at<now()-interval '30 days';
 if not exists(select 1 from telegram_private.jobs where (state='pending' or (state='sending' and lease_until<now())) and next_at<=now()) then return;end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';if secret is null then return;end if;
 s:=encode(extensions.hmac(convert_to(t::text||E'\n'||n::text||E'\ntelegram:dispatch\n{}','UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 perform net.http_post(url:='https://hris.thenextperience.com/api/telegram-dispatch',body:=jsonb_build_object('timestamp',t,'nonce',n,'signature',s),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end$$;
revoke all on all functions in schema telegram_private from public,anon,authenticated;
revoke all on function public.telegram_account(text),public.telegram_worker(bigint,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.telegram_account(text) to authenticated;
grant execute on function public.telegram_worker(bigint,uuid,text,text,text) to anon,authenticated;
select cron.schedule('hris-telegram','* * * * *','select telegram_private.dispatch_tick()');
