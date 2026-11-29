create or replace function telegram_private.dispatch_tick() returns void language plpgsql security definer set search_path='' as $$
declare secret text;t bigint:=floor(extract(epoch from clock_timestamp()));n uuid:=gen_random_uuid();s text;begin
 delete from telegram_private.nonces where created_at<now()-interval '10 minutes';
 delete from telegram_private.links where expires_at<now();
 delete from telegram_private.jobs where created_at<now()-interval '30 days';
 if not exists(select 1 from telegram_private.jobs where (state='pending' or (state='sending' and lease_until<now())) and next_at<=now()) then return;end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';if secret is null then return;end if;
 s:=encode(extensions.hmac(convert_to(t::text||E'\n'||n::text||E'\ntelegram:dispatch\n{}','UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 perform net.http_post(url:='https://hris.thenextperience.com/api/phone-push?telegram=dispatch',body:=jsonb_build_object('timestamp',t,'nonce',n,'signature',s),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end$$;
