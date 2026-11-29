-- Keep account linking independent of frontend hosting secrets; expose only the current employee test result.
create or replace function public.telegram_account(p_action text default 'status') returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor(); token text; j uuid; result jsonb;begin
 perform pg_advisory_xact_lock(hashtextextended(a::text,8));
 if p_action='status' then
 select jsonb_build_object('connected',true,'username',username,'connected_at',connected_at) into result from telegram_private.accounts where user_id=a;
 return coalesce(result,'{"connected":false}'::jsonb) || jsonb_build_object('last_test',(select jsonb_build_object('id',id,'state',state,'sent_at',sent_at,'created_at',created_at) from telegram_private.jobs where user_id=a and kind='test' order by created_at desc limit 1));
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
 perform telegram_private.dispatch_tick();
 return jsonb_build_object('job_id',j);
 end if;
 raise exception 'Unsupported action';
end$$;

