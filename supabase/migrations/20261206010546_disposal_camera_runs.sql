create table disposal.exits(
 id uuid primary key default gen_random_uuid(),unit_id uuid not null references public.business_units(id),name text not null check(length(trim(name)) between 1 and 100),
 mode text not null default 'off' check(mode in('off','pilot','live')),camera text not null default '',camera_name text not null default '',
 recorder text not null default '',playback text not null default '',opens time not null default '00:00',closes time not null default '00:00',
 minutes integer not null default 5 check(minutes between 1 and 60),revision integer not null default 1,generation integer not null default 1,
 token_hash bytea,approved_model text,live_since timestamptz,last_contact timestamptz,unique(unit_id,name)
);
create unique index disposal_designated_camera on disposal.exits(unit_id,camera) where mode<>'off' and camera<>'';
-- Retain the former counting policy so an authenticated branch can deliver a delayed, previously valid capture.
create table disposal.retired_configs(exit_id uuid not null references disposal.exits(id),generation integer not null,mode text not null,camera text not null,
 approved_model text,live_since timestamptz,minutes integer not null,retired_at timestamptz not null,primary key(exit_id,generation,mode));
create function disposal.retire_config() returns trigger language plpgsql set search_path='' as $$
begin
 if old.mode<>'off' and (old.generation,old.mode) is distinct from (new.generation,new.mode) then
  insert into disposal.retired_configs values(old.id,old.generation,old.mode,old.camera,old.approved_model,old.live_since,old.minutes,clock_timestamp());
 end if;return new;
end $$;
create trigger archive_camera_mode before update of generation,mode on disposal.exits for each row execute function disposal.retire_config();
create function disposal.seed_exit() returns trigger language plpgsql security definer set search_path='' as $$
begin insert into disposal.exits(unit_id,name) values(new.id,'Disposal exit');return new;end $$;
create trigger default_disposal_exit after insert on public.business_units for each row execute function disposal.seed_exit();
insert into disposal.exits(unit_id,name,mode,camera,camera_name)
select id,case when name='The Fun Roof' then 'Trash exit' else 'Disposal exit' end,
case when name='The Fun Roof' then 'pilot' else 'off' end,case when name='The Fun Roof' then 'TFR-TRASH-01' else '' end,
case when name='The Fun Roof' then 'Trash exit camera' else '' end from public.business_units;

alter table disposal.checks alter column found drop not null,
 add column exit_id uuid references disposal.exits(id),add column declared_bag_count integer not null default 1 check(declared_bag_count>0),
 add column original_bag_count integer not null default 1 check(original_bag_count>0),
 add column stage text not null default 'legacy' check(stage in('legacy','prepared','out','submitted')),
 add column stream text not null default 'live' check(stream in('test','pilot','live')),
 add column camera_enabled boolean not null default false,add column camera text,add column generation integer,
 add column match_minutes integer not null default 5,add column prepared_at timestamptz not null default now(),
 add column actual_at timestamptz,add column finished_at timestamptz,add column revision integer not null default 1;
create index disposal_match_run on disposal.checks(exit_id,stream,generation,actual_at) where actual_at is not null;
create table disposal.bag_marks(id uuid primary key,run_id uuid not null references disposal.checks(id),bag_no integer not null check(bag_no>0),
 kind text not null check(kind in('shown','flagged')),reason text,at_time timestamptz not null default clock_timestamp(),
 actor uuid not null references public.hris_users(id),active boolean not null default true,received_at timestamptz not null default clock_timestamp());
create unique index disposal_active_bag on disposal.bag_marks(run_id,bag_no) where active;
create table disposal.changes(id uuid primary key,run_id uuid references disposal.checks(id),exit_id uuid not null references disposal.exits(id),
 actor uuid not null references public.hris_users(id),action text not null,info jsonb not null default '{}',fp bytea not null,at_time timestamptz not null default clock_timestamp());
create index disposal_change_run on disposal.changes(run_id,at_time);
create table disposal.camera_events(
 id uuid primary key,exit_id uuid not null references disposal.exits(id),unit_id uuid not null references public.business_units(id),
 camera text not null,generation integer not null,stream text not null check(stream in('test','pilot','live')),model text not null,
 kind text not null check(kind in('crossing','coverage')),captured timestamptz not null,until_time timestamptz not null,
 original_count integer check(original_count>=0),quality text not null check(quality in('clear','overlap','direction','blocked','offline','unclear')),
 clip text not null default '',received timestamptz not null default now(),window_minutes integer not null,
 run_id uuid references disposal.checks(id),manual_link boolean not null default false,disposition text not null default 'pending',
 reviewed_count integer check(reviewed_count>=0),review_quality text check(review_quality in('clear','inconclusive')),
 fp bytea not null,revision integer not null default 1
);
create index disposal_stream_time on disposal.camera_events(exit_id,generation,stream,captured);
create index disposal_event_run on disposal.camera_events(run_id);
create index disposal_unresolved on disposal.camera_events(captured) where disposition='pending' and kind='crossing';
create table disposal.reviews(id uuid primary key,exit_id uuid not null references disposal.exits(id),run_id uuid references disposal.checks(id),
 event_id uuid references disposal.camera_events(id),bag_id uuid references disposal.bag_marks(id),actor uuid not null references public.hris_users(id),
 action text not null,reason text not null check(length(trim(reason)) between 1 and 1000),info jsonb not null,at_time timestamptz not null default clock_timestamp());
create index disposal_review_run on disposal.reviews(run_id,at_time);
create index disposal_review_event on disposal.reviews(event_id,at_time);
create index disposal_review_bag on disposal.reviews(bag_id,at_time);
create table disposal.calibration(id uuid primary key,exit_id uuid not null references disposal.exits(id),generation integer not null,model text not null,
 shift text not null check(shift in('daytime','closing')),from_time timestamptz not null,to_time timestamptz not null,manual integer not null check(manual>=0),
 automatic integer not null,multi boolean not null,clear boolean not null,reason text not null,actor uuid not null references public.hris_users(id),at_time timestamptz not null default now());
create index disposal_validation_exit on disposal.calibration(exit_id,generation);
do $$declare n text;begin foreach n in array array['exits','retired_configs','bag_marks','changes','camera_events','reviews','calibration'] loop
 execute format('alter table disposal.%I enable row level security',n);execute format('revoke all on disposal.%I from public,anon,authenticated',n);end loop;end$$;

-- A channel has complete coverage only when locally analyzed intervals cover its entire window.
create function disposal.covered(x uuid,g integer,s text,a timestamptz,b timestamptz,detector text default null) returns boolean
language sql stable set search_path='' as $$
select coalesce(range_agg(tstzrange(e.captured,e.until_time,'[)')) filter(where e.quality='clear') @> tstzrange(a,b,'[)'),false)
 and not coalesce(bool_or(e.quality<>'clear'),false) from disposal.camera_events e
 where e.exit_id=x and e.generation=g and e.stream=s and (detector is null or e.model=detector) and e.kind='coverage' and e.captured<b and e.until_time>a
$$;
create function disposal.fits(c disposal.checks,e disposal.camera_events) returns boolean language sql stable set search_path='' as $$
select c.exit_id=e.exit_id and c.stream=e.stream and c.generation=e.generation and c.camera_enabled and c.actual_at is not null
 and e.captured between c.actual_at-make_interval(mins=>c.match_minutes) and coalesce(c.finished_at,clock_timestamp())+make_interval(mins=>c.match_minutes)
$$;
create function disposal.match_events(x uuid,s text,a timestamptz,b timestamptz,only_id uuid default null) returns void language plpgsql set search_path='' as $$
declare e disposal.camera_events; candidates uuid[]; d text; chosen uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(x::text,482));
 for e in select * from disposal.camera_events where exit_id=x and stream=s and kind='crossing' and not manual_link
  and captured between a and b and (only_id is null or id=only_id) for update loop
  select array_agg(c.id) into candidates from disposal.checks c where c.exit_id=x and c.stream=s and disposal.fits(c,e);
  chosen:=null;
  if cardinality(candidates)=1 then chosen:=candidates[1];d:='assigned';
  elsif cardinality(candidates)>1 then d:='ambiguous';
  elsif coalesce(e.review_quality,e.quality)='clear' and coalesce(e.reviewed_count,e.original_count)=0 then d:='empty';
  elsif now()<e.captured+make_interval(mins=>e.window_minutes) then d:='pending';
  elsif coalesce(e.review_quality,e.quality)<>'clear' and coalesce(e.reviewed_count,e.original_count,0)=0 then d:='unclear';
  else d:='unlogged';end if;
  update disposal.camera_events set run_id=chosen,disposition=d,revision=revision+1 where id=e.id and (run_id,disposition) is distinct from (chosen,d);
 end loop;
end $$;
create function disposal.camera_tick() returns void language plpgsql security definer set search_path='' as $$
declare v record;begin
 for v in select exit_id,stream,min(captured) a,max(captured) b from disposal.camera_events
 where disposition='pending' and kind='crossing' and captured+make_interval(mins=>window_minutes)<=now() group by exit_id,stream order by exit_id,stream loop
 perform disposal.match_events(v.exit_id,v.stream,v.a,v.b);end loop;
end $$;
do $$begin if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('disposal-camera-reconciliation','* * * * *','select disposal.camera_tick()');end if;end$$;

create function disposal.summary(c disposal.checks) returns jsonb language plpgsql stable set search_path='' as $$
declare n integer;unclear boolean;raw_n integer;raw_unclear boolean;reviewed_event boolean;complete boolean;status text;observed integer;delta integer;automatic_count integer;automatic_status text;rv disposal.reviews;
 a timestamptz:=c.actual_at-make_interval(mins=>c.match_minutes); b timestamptz:=c.finished_at+make_interval(mins=>c.match_minutes);
begin
 if c.camera_enabled and c.actual_at is not null then
  select sum(coalesce(e.reviewed_count,e.original_count)) filter(where coalesce(e.review_quality,e.quality)='clear'),
    bool_or(coalesce(e.review_quality,e.quality)<>'clear'),sum(e.original_count) filter(where e.quality='clear'),
    bool_or(e.quality<>'clear'),bool_or(e.review_quality is not null) into n,unclear,raw_n,raw_unclear,reviewed_event from disposal.camera_events e where e.run_id=c.id and e.kind='crossing';
 end if;
 if not c.camera_enabled then status:='off';
 elsif c.stage<>'submitted' or now()<b then status:='pending';
 else
  complete:=disposal.covered(c.exit_id,c.generation,c.stream,a,b)
   and not exists(select 1 from disposal.camera_events e where e.exit_id=c.exit_id and e.stream=c.stream and e.disposition='ambiguous' and disposal.fits(c,e));
  if complete and not coalesce(unclear,false) then observed:=coalesce(n,0);delta:=observed-c.declared_bag_count;status:=case when delta=0 then 'matched' else 'mismatch' end;
  else status:='unverifiable';end if;
 end if;
 automatic_status:=status;
 if status not in('off','pending') then
  if complete and not coalesce(raw_unclear,false) then
   automatic_count:=coalesce(raw_n,0);automatic_status:=case when automatic_count=c.declared_bag_count then 'matched' else 'mismatch' end;
  else automatic_status:='unverifiable';end if;
 end if;
 if status not in ('off','pending') then
  select * into rv from disposal.reviews where run_id=c.id and action in ('verify_run_count','run_inconclusive') order by at_time desc,id desc limit 1;
  if rv.action='verify_run_count' then observed:=(rv.info->>'count')::integer;delta:=observed-c.declared_bag_count;status:=case when delta=0 then 'matched' else 'mismatch' end;
  elsif rv.action='run_inconclusive' then observed:=null;delta:=null;status:='unverifiable';end if;
 end if;
 return jsonb_build_object('status',status,'observed',observed,'partial',n,'difference',delta,'window_end',b,'automatic_count',automatic_count,'automatic_status',automatic_status,'reviewed',rv.id is not null or coalesce(reviewed_event,false));
end $$;
create function disposal.event_json(e disposal.camera_events) returns jsonb language sql stable set search_path='' as $$
select jsonb_build_object('id',e.id,'exit_id',e.exit_id,'camera',e.camera,'generation',e.generation,'stream',e.stream,'time',e.captured,'until',e.until_time,'original',e.original_count,
 'quality',e.quality,'reviewed_count',e.reviewed_count,'review_quality',e.review_quality,'clip',e.clip,'run_id',e.run_id,'status',e.disposition,'revision',e.revision,
 'candidates',coalesce((select jsonb_agg(c.id) from disposal.checks c where c.exit_id=e.exit_id and disposal.fits(c,e)),'[]'),
 'history',coalesce((select jsonb_agg(jsonb_build_object('action',v.action,'reason',v.reason,'by',u.full_name,'time',v.at_time,'info',v.info)
 order by v.at_time) from disposal.reviews v join public.hris_users u on u.id=v.actor where v.event_id=e.id),'[]'))
$$;
create function disposal.run_json(c disposal.checks,who uuid) returns jsonb language sql stable set search_path='' as $$
select jsonb_build_object('id',c.id,'unit_id',c.unit_id,'exit_id',c.exit_id,'exit_name',x.name,'station',c.station,'stage',c.stage,
 'prepared_at',c.prepared_at,'actual_at',c.actual_at,'finished_at',c.finished_at,'stream',c.stream,'camera_enabled',c.camera_enabled,
 'camera',c.camera,'generation',c.generation,'original',c.original_bag_count,'declared',c.declared_bag_count,'revision',c.revision,'can_edit',c.checker_id=who or operations_private.manager(c.unit_id),
 'shown',(select count(*) from disposal.bag_marks where run_id=c.id and active and kind='shown'),
 'flagged',(select count(*) from disposal.bag_marks where run_id=c.id and active and kind='flagged'),
 'bags',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'bag_no',m.bag_no,'kind',m.kind,'reason',m.reason,'time',m.at_time,'received_at',m.received_at,'active',m.active,
  'review',(select rv.action from disposal.reviews rv where rv.bag_id=m.id order by rv.at_time desc,rv.id desc limit 1)) order by m.bag_no,m.at_time)
  from disposal.bag_marks m where m.run_id=c.id),'[]'),
 'corrections',coalesce((select jsonb_agg(h.info||jsonb_build_object('time',h.at_time,'by',u.full_name) order by h.at_time) from disposal.changes h
 join public.hris_users u on u.id=h.actor where h.run_id=c.id and h.action='correct'),'[]'),
 'reconciliation',disposal.summary(c),'witness',w.full_name,'checker',u.full_name,'found',c.found,'item',c.item,'secured_by',c.secured_by,'witnessed_at',c.witnessed_at,
 'can_witness',c.stage='submitted' and c.witness_id is null and c.checker_id<>who,
 'can_view_photo',c.found and (who in(c.checker_id,c.witness_id) or operations_private.manager(c.unit_id)),
 'events',case when operations_private.manager(c.unit_id) then coalesce((select jsonb_agg(disposal.event_json(e) order by e.captured) from disposal.camera_events e where e.run_id=c.id),'[]') else '[]'::jsonb end,
 'review_history',case when operations_private.manager(c.unit_id) then coalesce((select jsonb_agg(jsonb_build_object('action',v.action,'reason',v.reason,'info',v.info,'by',h.full_name,'time',v.at_time) order by v.at_time)
 from disposal.reviews v join public.hris_users h on h.id=v.actor where v.run_id=c.id or v.event_id in(select ee.id from disposal.camera_events ee where ee.run_id=c.id)),'[]') else '[]'::jsonb end)
 from disposal.exits x join public.hris_users u on u.id=c.checker_id left join public.hris_users w on w.id=c.witness_id where x.id=c.exit_id
$$;

create function disposal.finish_run(r disposal.checks,p jsonb) returns void language plpgsql set search_path='' as $$
declare found_item boolean:=(p->>'found')::boolean; item_name text:=nullif(trim(p->>'item'),'');custody text:=nullif(trim(p->>'custody'),'');pic bytea;
begin
 if r.stage<>'out' or r.actual_at is null then raise exception 'Tap Taking bags out now before submitting';end if;
 if r.camera_enabled and (select count(*) from disposal.bag_marks where run_id=r.id and active)<>r.declared_bag_count then raise exception 'Show or flag every declared bag';end if;
 if found_item is null then raise exception 'Select a check result';end if;
 if found_item then
  if coalesce(length(item_name),0) not between 1 and 500 or coalesce(length(custody),0) not between 1 and 150 then raise exception 'Describe the item and who secured it';end if;
  if coalesce(length(p->>'photo'),0) not between 8 and 682668 then raise exception 'Attach the item photo';end if;
  pic:=decode(p->>'photo','base64');
  if octet_length(pic) not between 4 and 512000 or substring(pic from 1 for 2)<>decode('ffd8','hex') or substring(pic from octet_length(pic)-1 for 2)<>decode('ffd9','hex') then raise exception 'Attach a JPEG up to 500 KB';end if;
  insert into disposal.photos values(r.id,pic);
 elsif item_name is not null or custody is not null or p->>'photo' is not null then raise exception 'Select Item found to attach evidence';end if;
 update disposal.checks set found=found_item,item=item_name,secured_by=custody,stage='submitted',finished_at=clock_timestamp() where id=r.id;
 if found_item and r.stream<>'test' then
  insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
  select distinct ur.user_id::text,'info','Disposal Check · item found',b.name||' · '||r.station,
   '/operations?view=Disposal%20Check&unit='||r.unit_id||'&day='||(r.actual_at at time zone 'Asia/Manila')::date||'&check='||r.id,r.id::text,'disposal-found:'||r.id
  from public.user_roles ur join public.business_units b on b.id=r.unit_id where ur.role_id='Board of Director' and ur.is_active
  and operations_private.role_unit(ur.user_id,r.unit_id,array['Board of Director']) on conflict do nothing;
 end if;
end $$;
create function disposal.write_run(p_id uuid,p_unit uuid,p_action text,p_op uuid,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=operations_private.actor();r disposal.checks;x disposal.exits;h disposal.changes;finger bytea:=sha256(convert_to(p::text,'UTF8'));
 n integer:=(p->>'count')::integer; pos integer; last_t timestamptz; note text:=trim(p->>'reason'); info jsonb:='{}';ts timestamptz:=clock_timestamp();tap timestamptz;
begin
 if p_id is null or p_op is null or p is null or not disposal.in_unit(who,p_unit) or not private.business_unit_operating(p_unit) then raise exception 'Choose an active authorized unit' using errcode='42501';end if;
 select * into x from disposal.exits where id=coalesce((select exit_id from disposal.checks where id=p_id and unit_id=p_unit),(p->>'exit_id')::uuid) and unit_id=p_unit;
 if x.id is null then raise exception 'Exit unavailable' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(x.id::text,482));
 select * into x from disposal.exits where id=x.id;
 select * into r from disposal.checks where id=p_id and unit_id=p_unit for update;
 select * into h from disposal.changes where id=p_op;
 if h.id is not null then
  if h.run_id=p_id and h.actor=who and h.action=p_action and h.fp=finger then return disposal.run_json(r,who);end if;raise exception 'Request already used';end if;
 tap:=coalesce((p->>'tapped_at')::timestamptz,ts);
 if not isfinite(tap) or tap>ts+interval '30 seconds' or tap<ts-interval '12 hours' or (r.id is not null and tap<r.prepared_at-interval '30 seconds') then raise exception 'Check the device clock before recording the disposal time';end if;
 if p_action in('prepare','depart','quick') then
  if r.id is not null then raise exception 'This run already exists. Reopen it.';end if;
  if n is null or n<=0 then raise exception 'Choose a positive whole number of bags';end if;
  if p_action='quick' and x.mode<>'off' then raise exception 'Show or flag each bag before submitting';end if;
  insert into disposal.checks(id,unit_id,exit_id,checker_id,station,found,checked_at,declared_bag_count,original_bag_count,stage,stream,camera_enabled,camera,generation,match_minutes,actual_at)
  values(p_id,p_unit,x.id,who,coalesce(nullif(trim(p->>'station'),''),x.name),null,case when p_action='prepare' then ts else tap end,n,n,case when p_action='prepare' then 'prepared' else 'out' end,
   case when p->>'test'='true' then 'test' when x.mode='pilot' then 'pilot' else 'live' end,x.mode<>'off',x.camera,x.generation,x.minutes,case when p_action<>'prepare' then tap end) returning * into r;
  if p_action='quick' then perform disposal.finish_run(r,p);end if;
 else
  if r.id is null or r.stage='legacy' or (r.checker_id<>who and not operations_private.manager(p_unit)) then raise exception 'Run unavailable' using errcode='42501';end if;
  if r.stage='submitted' or r.revision is distinct from (p->>'revision')::integer then raise exception 'This run changed. Refresh before continuing.' using errcode='40001';end if;
  case p_action
  when 'start' then
   if r.stage<>'prepared' then raise exception 'Actual run time is already recorded';end if;
   update disposal.checks set stage='out',actual_at=tap,checked_at=tap where id=r.id;
  when 'correct' then
   if n is null or n<=0 or n=r.declared_bag_count or coalesce(length(note),0) not between 1 and 500 then raise exception 'Enter the corrected count and reason';end if;
   info:=jsonb_build_object('before',r.declared_bag_count,'after',n,'reason',note);
   update disposal.bag_marks set active=false where run_id=r.id and bag_no>n and active;
   update disposal.checks set declared_bag_count=n where id=r.id;
  when 'shown','flagged' then
   select coalesce(max(bag_no),0)+1,max(received_at) into pos,last_t from disposal.bag_marks where run_id=r.id and active;
   if not r.camera_enabled or pos>r.declared_bag_count or pos is distinct from (p->>'bag')::integer then raise exception 'Refresh the next bag before continuing';end if;
   if last_t is not null and ts-last_t<interval '850 milliseconds' then raise exception 'Show the next bag before tapping again';end if;
   if p_action='flagged' and coalesce(length(note),0) not between 1 and 500 then raise exception 'Give a reason for this bag';end if;
   insert into disposal.bag_marks values(p_op,r.id,pos,p_action,case when p_action='flagged' then note end,tap,who,true,ts);
  when 'finish' then perform disposal.finish_run(r,p);
  else raise exception 'Unknown run action';end case;
 end if;
 insert into disposal.changes(id,run_id,exit_id,actor,action,info,fp) values(p_op,p_id,x.id,who,p_action,info,finger);
 update disposal.checks set revision=revision+1 where id=p_id returning * into r;
 if r.camera_enabled and r.actual_at is not null and p_action in('depart','start','finish') then
  perform disposal.match_events(x.id,r.stream,r.actual_at-make_interval(mins=>r.match_minutes),coalesce(r.finished_at,ts)+make_interval(mins=>r.match_minutes));end if;
 return disposal.run_json(r,who);
end $$;
create function disposal.exit_json(x disposal.exits,mgr boolean) returns jsonb language sql stable set search_path='' as $$
select jsonb_build_object('id',x.id,'name',x.name,'unit_id',x.unit_id,'mode',x.mode,'camera',x.camera,'camera_name',x.camera_name,'minutes',x.minutes,'generation',x.generation)
 ||case when mgr then jsonb_build_object('revision',x.revision,'opens',x.opens,'closes',x.closes,'recorder',x.recorder,'playback',x.playback,
 'paired',x.token_hash is not null,'last_contact',x.last_contact,'live_since',x.live_since,'approved_model',x.approved_model,
 'models',coalesce((select jsonb_agg(q.model) from(select distinct model from disposal.camera_events where exit_id=x.id and generation=x.generation and stream='pilot' and quality='clear' limit 12)q),'[]'),
 'samples',coalesce((select jsonb_agg(jsonb_build_object('shift',k.shift,'manual',k.manual,'automatic',k.automatic,'multi',k.multi,'clear',k.clear,'model',k.model,'from',k.from_time,'to',k.to_time,'reason',k.reason) order by k.at_time desc)
 from disposal.calibration k where k.exit_id=x.id and k.generation=x.generation),'[]')) else '{}'::jsonb end
$$;
create function disposal.workspace(p_unit uuid,p_day date,p_test boolean) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare who uuid:=operations_private.actor();base jsonb:=disposal.read_log(p_unit,p_day); is_mgr boolean:=coalesce(p_unit is not null and operations_private.manager(p_unit),false);
 a timestamptz:=p_day::timestamp at time zone 'Asia/Manila';b timestamptz:=(p_day+1)::timestamp at time zone 'Asia/Manila';today boolean:=p_day=(now() at time zone 'Asia/Manila')::date;
begin
 return base||jsonb_build_object('manager',is_mgr,'entries',case when p_test then '[]'::jsonb else base->'entries' end,
 'exits',coalesce((select jsonb_agg(disposal.exit_json(x,is_mgr) order by x.name) from disposal.exits x where x.unit_id=p_unit),'[]'),
 'runs',coalesce((select jsonb_agg(disposal.run_json(c,who) order by coalesce(c.actual_at,c.prepared_at) desc) from disposal.checks c
   where (p_unit is null or c.unit_id=p_unit) and disposal.in_unit(who,c.unit_id) and c.stage<>'legacy' and (c.stream='test')=p_test and
   (coalesce(c.actual_at,c.prepared_at)>=a and coalesce(c.actual_at,c.prepared_at)<b or today and (c.stage<>'submitted' or c.witness_id is null))),'[]'),
 'exceptions',case when is_mgr then coalesce((select jsonb_agg(disposal.event_json(e) order by e.captured desc) from disposal.camera_events e
 where e.unit_id=p_unit and e.kind='crossing' and (e.stream='test')=p_test and e.disposition in('ambiguous','unclear','unlogged','reviewed_unlogged')
 and ((e.captured>=a and e.captured<b) or (today and e.disposition<>'reviewed_unlogged' and e.captured<b))),'[]') else '[]'::jsonb end);
end $$;

create or replace function disposal.read_log(p_unit uuid,p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := operations_private.actor();
  today date := (now() at time zone 'Asia/Manila')::date;
  start_time timestamptz := p_day::timestamp at time zone 'Asia/Manila';
  end_time timestamptz := (p_day+1)::timestamp at time zone 'Asia/Manila';
  result jsonb;
begin
  if p_day is null then raise exception 'Choose a date'; end if;
  if p_unit is not null and not disposal.in_unit(actor,p_unit) then
    raise exception 'Choose an authorized business unit' using errcode='42501';
  end if;
  with units as materialized (
    select b.id,b.name,private.business_unit_operating(b.id) as active,
           private.business_unit_operating(b.id,p_day) as operating_on_day
    from public.business_units b where (p_unit is null or b.id=p_unit) and disposal.in_unit(actor,b.id)
  ), entries as (
    select c.id,c.unit_id,u.name as unit_name,c.station,c.checked_at,c.found,c.item,c.secured_by,
           h.full_name as checker,w.full_name as witness,c.witnessed_at,
           c.witness_id is null and c.checker_id<>actor as can_witness,
           c.found and (actor in(c.checker_id,c.witness_id) or operations_private.manager(c.unit_id)) is true as can_view_photo,
           c.checked_at < start_time as carried_over
    from disposal.checks c join units u on u.id=c.unit_id join public.hris_users h on h.id=c.checker_id
    left join public.hris_users w on w.id=c.witness_id
    where c.stage in ('legacy','submitted') and c.stream<>'test' and ((c.checked_at>=start_time and c.checked_at<end_time)
       or (p_day=today and c.witness_id is null and c.checked_at<start_time))
  )
  select jsonb_build_object(
    'units',coalesce((select jsonb_agg(to_jsonb(u) order by name) from units u),'[]'::jsonb),
    'entries',coalesce((select jsonb_agg(to_jsonb(e) order by checked_at desc,id) from entries e),'[]'::jsonb)
  ) into result;
  return result;
end $$;
create or replace function disposal.witness_check(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := operations_private.actor(); entry disposal.checks;
begin
  select * into entry from disposal.checks where id=p_id for update;
  if entry.id is null or not disposal.in_unit(actor,entry.unit_id) then
    raise exception 'Check unavailable' using errcode='42501';
  end if;
  if entry.stage not in ('legacy','submitted') then raise exception 'Finish the run before witnessing it';end if;
  if entry.checker_id=actor then raise exception 'A different employee must witness this check'; end if;
  if entry.witness_id=actor then return; end if;
  if entry.witness_id is not null then raise exception 'Another witness has already confirmed this check'; end if;
  update disposal.checks set witness_id=actor,witnessed_at=now() where id=p_id;
end $$;
create or replace function disposal.record_check(p_id uuid, p_unit uuid, p_station text, p_found boolean,
  p_item text, p_secured_by text, p_photo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := operations_private.actor();
  saved disposal.checks;
  photo bytea;
begin
  if p_unit is null or not disposal.in_unit(actor,p_unit) or not exists
     (select 1 from public.business_units where id=p_unit) then
    raise exception 'Choose an authorized business unit' using errcode='42501';
  end if;
  if not private.business_unit_operating(p_unit) then raise exception 'This business unit is inactive'; end if;
  if not exists(select 1 from disposal.checks where id=p_id) and exists(select 1 from disposal.exits where unit_id=p_unit and mode<>'off') then
    raise exception 'Open the updated Disposal Check to select the exit and record the run';end if;
  p_station := trim(p_station);
  p_item := nullif(trim(p_item),'');
  p_secured_by := nullif(trim(p_secured_by),'');
  if p_id is null or coalesce(length(p_station),0) not between 1 and 100 or p_found is null then
    raise exception 'Enter a station and select a result';
  end if;
  if p_found then
    if coalesce(length(p_item),0) not between 1 and 500 or coalesce(length(p_secured_by),0) not between 1 and 150 then
      raise exception 'Describe the item and record who secured it';
    end if;
    if coalesce(length(p_photo),0) not between 8 and 682668 then raise exception 'Attach a JPEG photo up to 500 KB'; end if;
    photo := decode(p_photo,'base64');
    if octet_length(photo) not between 4 and 512000 or substring(photo from 1 for 2) <> decode('ffd8','hex')
      or substring(photo from octet_length(photo)-1 for 2) <> decode('ffd9','hex') then
      raise exception 'Attach a JPEG photo up to 500 KB';
    end if;
  elsif p_item is not null or p_secured_by is not null or p_photo is not null then
    raise exception 'Select Item found to attach item details';
  end if;

  insert into disposal.checks(id,unit_id,checker_id,station,found,item,secured_by)
    values(p_id,p_unit,actor,p_station,p_found,p_item,p_secured_by)
    on conflict(id) do nothing returning * into saved;
  if saved.id is null then
    select * into saved from disposal.checks where id=p_id;
    if (saved.unit_id,saved.checker_id,saved.station,saved.found,saved.item,saved.secured_by)
      is distinct from (p_unit,actor,p_station,p_found,p_item,p_secured_by)
      or (select jpeg from disposal.photos where check_id=p_id) is distinct from photo then
      raise exception 'This check was already submitted with different details';
    end if;
    return p_id;
  end if;
  if p_found then
    insert into disposal.photos(check_id,jpeg) values(p_id,photo);
    insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
      select distinct r.user_id::text,'info','Disposal Check · item found',
        b.name || ' · ' || p_station || ' · ' || to_char(saved.checked_at at time zone 'Asia/Manila','HH24:MI') || ' Manila',
        '/operations?view=Disposal%20Check&unit=' || p_unit::text || '&day=' ||
          to_char(saved.checked_at at time zone 'Asia/Manila','YYYY-MM-DD') || '&check=' || p_id::text,
        p_id::text,'disposal-found:' || p_id::text
      from public.user_roles r join public.business_units b on b.id=p_unit
      where r.role_id='Board of Director' and r.is_active
        and operations_private.role_unit(r.user_id,p_unit,array['Board of Director'])
      on conflict do nothing;
  end if;
  return p_id;
end $$;

create function disposal.configure(p_unit uuid,p_exit uuid,p_action text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=operations_private.actor();x disposal.exits;old disposal.exits;secret text;selected_model text:=p->>'model';a timestamptz;b timestamptz;
 n integer;manual integer;multi boolean;ok boolean;day_sample boolean;closing_sample boolean;clip_link text;
begin
 if not disposal.in_unit(who,p_unit) or not operations_private.manager(p_unit) or not private.business_unit_operating(p_unit) then raise exception 'BU manager access required' using errcode='42501';end if;
 if p_action='add' then
  insert into disposal.exits(unit_id,name) values(p_unit,trim(p->>'name')) returning * into x;return disposal.exit_json(x,true);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_exit::text,482));select * into x from disposal.exits where id=p_exit and unit_id=p_unit for update;
 if x.id is null then raise exception 'Exit unavailable' using errcode='42501';end if;
 if (p->>'revision')::integer is distinct from x.revision then raise exception 'Settings changed. Refresh before saving';end if;
 old:=x;
 case p_action
 when 'save' then
  x.name:=trim(p->>'name');x.recorder:=trim(coalesce(p->>'recorder',''));x.camera:=trim(coalesce(p->>'camera',''));x.camera_name:=trim(coalesce(p->>'camera_name',''));
  x.mode:=p->>'mode';x.opens:=(p->>'opens')::time;x.closes:=(p->>'closes')::time;x.minutes:=(p->>'minutes')::integer;x.playback:=trim(coalesce(p->>'playback',''));
  if x.mode not in ('off','pilot','live') or (x.mode='live' and old.mode<>'live') then raise exception 'Validate the exit before enabling live counts';end if;
  if length(x.recorder)>150 or length(x.camera_name)>100 or length(x.camera)>100 or (x.mode<>'off' and (x.camera!~'^[A-Za-z0-9_.-]{1,100}$' or x.camera_name='')) then raise exception 'Enter a camera ID and display name';end if;
  if x.playback<>'' and (length(x.playback)>500 or x.playback!~'^https://[A-Za-z0-9.:-]+/' or x.playback ~* '(@|password|passwd|token=|secret=|key=)' or x.playback !~ '\{(utc|epoch|manila|ref)\}') then raise exception 'Use an HTTPS recorder playback template with a timestamp or clip placeholder and no credentials';end if;
  if (x.camera,x.recorder) is distinct from (old.camera,old.recorder) or x.mode<>old.mode then
   x.generation:=old.generation+1;x.approved_model:=null;x.live_since:=null;if x.mode='live' then x.mode:='pilot';end if;
   if x.camera<>old.camera or x.mode='off' then x.token_hash:=null;end if;
  end if;
  update disposal.exits set name=x.name,recorder=x.recorder,camera=x.camera,camera_name=x.camera_name,playback=x.playback,opens=x.opens,closes=x.closes,
   minutes=x.minutes,mode=x.mode,generation=x.generation,approved_model=x.approved_model,live_since=x.live_since,token_hash=x.token_hash,revision=revision+1 where id=x.id returning * into x;
 when 'key' then
  if x.mode='off' then raise exception 'Enable the review-only pilot at this exit first';end if;
  secret:='dc1_'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update disposal.exits set token_hash=sha256(convert_to(secret,'UTF8')),revision=revision+1 where id=x.id returning * into x;
 when 'sample' then
  a:=(p->>'from')::timestamptz;b:=(p->>'to')::timestamptz;manual:=(p->>'manual')::integer;multi:=(p->>'multi')::boolean;
  if x.mode<>'pilot' or a is null or b is null or b<=a or b>now() or b-a>interval '12 hours' or coalesce(length(trim(p->>'reason')),0) not between 1 and 1000 or coalesce(selected_model,'')!~'^[a-f0-9]{64}$' then raise exception 'Enter an actual pilot footage interval, detector and review notes';end if;
  if multi and manual<2 then raise exception 'Multi-bag footage must show at least two bags';end if;
  if exists(select 1 from disposal.calibration k where k.exit_id=x.id and k.generation=x.generation and k.model=selected_model and k.shift<>p->>'shift' and tstzrange(k.from_time,k.to_time,'[)') && tstzrange(a,b,'[)')) then raise exception 'Use different daytime and closing footage';end if;
  ok:=disposal.covered(x.id,x.generation,'pilot',a,b,selected_model);
  select coalesce(sum(e.original_count) filter(where e.quality='clear'),0),ok and not coalesce(bool_or(e.quality<>'clear'),false) into n,ok
   from disposal.camera_events e where e.exit_id=x.id and e.generation=x.generation and e.stream='pilot' and e.model=selected_model and e.kind='crossing' and e.captured>=a and e.captured<b;
  if not exists(select 1 from disposal.camera_events e where e.exit_id=x.id and e.generation=x.generation and e.stream='pilot' and e.model=selected_model and e.captured<b and e.until_time>=a) then raise exception 'No real pilot feed covers this sample';end if;
  insert into disposal.calibration values(gen_random_uuid(),x.id,x.generation,selected_model,p->>'shift',a,b,manual,n,multi,ok,trim(p->>'reason'),who,now());
  update disposal.exits set revision=revision+1 where id=x.id returning * into x;
 when 'activate' then
  if x.mode<>'pilot' or x.recorder='' or x.token_hash is null or p->>'verified' is distinct from 'true' then raise exception 'Confirm the actual recorder, view, time sync and detector first';end if;
  -- The latest sample for each shift must pass for this exact camera configuration and model.
  select count(*)=2 and bool_and(k.clear and k.manual=k.automatic and k.manual>0) and bool_or(k.multi) into ok
   from(select distinct on(s.shift) s.* from disposal.calibration s where s.exit_id=x.id and s.generation=x.generation and s.model=selected_model order by s.shift,s.at_time desc,s.id desc)k;
  if not coalesce(ok,false) then raise exception 'Matching daytime and closing samples, including a multi-bag carry, are required';end if;
  update disposal.exits set mode='live',approved_model=selected_model,live_since=now(),revision=revision+1 where id=x.id returning * into x;
 else raise exception 'Unknown setup action';end case;
 insert into disposal.changes(id,exit_id,actor,action,info,fp) values(gen_random_uuid(),x.id,who,'setup_'||p_action,
  jsonb_build_object('mode',x.mode,'generation',x.generation,'camera',x.camera),sha256(convert_to(p::text,'UTF8')));
 return disposal.exit_json(x,true)||case when secret is not null then jsonb_build_object('key',secret) else '{}'::jsonb end;
end $$;

create function disposal.device(p_key text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare x disposal.exits;arch disposal.retired_configs;capture_minutes integer; e disposal.camera_events;s text:=p->>'stream';k text:=p->>'kind';q text:=p->>'quality';a timestamptz;b timestamptz;
 n integer;uid uuid;g integer;fp bytea;ref text:=coalesce(p->>'clip','');model text:=p->>'model';
begin
 if coalesce(p_key,'')!~'^dc1_[a-f0-9]{64}$' or p is null or octet_length(p::text)>7000 then raise exception 'Connector unauthorized' using errcode='42501';end if;
 select * into x from disposal.exits where id=(p->>'exit_id')::uuid and unit_id=(p->>'unit_id')::uuid and (p->>'action'='event' or camera=p->>'camera')
  and token_hash=sha256(convert_to(p_key,'UTF8')) and mode<>'off' and private.business_unit_operating(unit_id);
 if x.id is null then raise exception 'Connector unauthorized' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(x.id::text,482));
 select * into x from disposal.exits where id=x.id and token_hash=sha256(convert_to(p_key,'UTF8')) and mode<>'off';
 if x.id is null then raise exception 'Connector unauthorized' using errcode='42501';end if;
 if p->>'action'='config' then
  update disposal.exits set last_contact=now() where id=x.id;
  return jsonb_build_object('mode',x.mode,'generation',x.generation,'opens',x.opens,'closes',x.closes,'timezone','Asia/Manila','approved_model',x.approved_model);end if;
 if p->>'action' is distinct from 'event' then raise exception 'Unknown event' using errcode='22023';end if;
 uid:=(p->>'event_id')::uuid;g:=(p->>'generation')::integer;a:=(p->>'captured')::timestamptz;b:=coalesce((p->>'until')::timestamptz,a);n:=(p->>'count')::integer;fp:=sha256(convert_to(p::text,'UTF8'));
 select * into e from disposal.camera_events where id=uid;
 if e.id is not null then if e.exit_id=x.id and e.fp=fp then return jsonb_build_object('accepted',uid,'duplicate',true);end if;raise exception 'Event ID conflict' using errcode='23505';end if;
 if s is null or s not in('test','pilot','live') or uid is null or coalesce(model,'')!~'^[a-f0-9]{64}$' then raise exception 'Wrong stream or unvalidated detector' using errcode='22023';end if;
 capture_minutes:=x.minutes;
 if g is distinct from x.generation or x.camera is distinct from p->>'camera' or (s<>'test' and s<>x.mode) then
  select * into arch from disposal.retired_configs h where h.exit_id=x.id and h.generation=g and h.camera=p->>'camera'
   and (s='test' or h.mode=s) and b<=h.retired_at order by h.retired_at desc limit 1;
  if arch.exit_id is null or (s='live' and (arch.approved_model is distinct from model or a<arch.live_since)) then raise exception 'Wrong stream, camera configuration or unvalidated detector' using errcode='22023';end if;
  capture_minutes:=arch.minutes;
 elsif s='live' and (model is distinct from x.approved_model or a<x.live_since) then raise exception 'Unvalidated live detector or time' using errcode='22023';end if;
 if a is null or not isfinite(a) or not isfinite(b) or b<a or b>clock_timestamp()+interval '1 minute' or
  coalesce(k,'') not in('coverage','crossing') or coalesce(q,'') not in('clear','unclear','direction','overlap','offline','blocked')
  or (k='coverage' and (a=b or b-a>interval '5 minutes' or n is not null)) or (k='crossing' and (b<>a or (q='clear' and n is null))) or n<0
  or length(ref)>180 or ref !~ '^[a-zA-Z0-9_.:/ +T-]*$' or strpos(ref,'://')>0 or strpos(ref,'..')>0 then raise exception 'Invalid camera event' using errcode='22023';end if;
 insert into disposal.camera_events(id,exit_id,unit_id,camera,generation,stream,model,kind,captured,until_time,original_count,quality,clip,window_minutes,fp,disposition)
 values(uid,x.id,x.unit_id,p->>'camera',g,s,model,k,a,b,n,q,ref,capture_minutes,fp,case when k='coverage' then 'coverage' else 'pending' end);
 if k='crossing' then perform disposal.match_events(x.id,s,a,a,uid);end if;
 update disposal.exits set last_contact=now() where id=x.id;return jsonb_build_object('accepted',uid);
end $$;

create function disposal.review(p_unit uuid,p_exit uuid,p_action text,p_op uuid,p jsonb) returns void language plpgsql security definer set search_path='' as $$
declare who uuid:=operations_private.actor();r disposal.checks;e disposal.camera_events;m disposal.bag_marks;prev disposal.reviews;why text:=trim(p->>'reason');
begin
 if not disposal.in_unit(who,p_unit) or not operations_private.manager(p_unit) or not exists(select 1 from disposal.exits where id=p_exit and unit_id=p_unit) then raise exception 'BU reviewer access required' using errcode='42501';end if;
 if p ? 'previous' then raise exception 'Invalid review details';end if;
 if p_op is null or coalesce(length(why),0) not between 1 and 1000 then raise exception 'Add a review reason';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_exit::text,482));
 select * into prev from disposal.reviews where id=p_op;
 if prev.id is not null then if prev.actor=who and prev.exit_id=p_exit and prev.action=p_action and (prev.info-'previous')=p then return;end if;raise exception 'Review token already used';end if;
 if p->>'run' is not null then select * into r from disposal.checks where id=(p->>'run')::uuid and exit_id=p_exit;if r.id is null then raise exception 'Run unavailable';end if;end if;
 if p->>'bag' is not null then select * into m from disposal.bag_marks where id=(p->>'bag')::uuid and run_id=r.id;if m.id is null then raise exception 'Bag unavailable';end if;end if;
 if p->>'event' is not null then select * into e from disposal.camera_events where id=(p->>'event')::uuid and exit_id=p_exit and kind='crossing' for update;
  if e.id is null or e.revision is distinct from (p->>'revision')::integer then raise exception 'Event unavailable or changed. Refresh';end if;end if;
 case p_action
 when 'opening_verified','opening_inconclusive' then
  if m.id is null then raise exception 'Select the individual bag footage';end if;
 when 'correct_count','count_inconclusive' then
  if e.id is null or (p_action='correct_count' and ((p->>'count')::integer is null or (p->>'count')::integer<0)) then raise exception 'Select an event and a non-negative count';end if;
  update disposal.camera_events set review_quality=case when p_action='correct_count' then 'clear' else 'inconclusive' end,
   reviewed_count=case when p_action='correct_count' then (p->>'count')::integer end,revision=revision+1 where id=e.id;
  perform disposal.match_events(p_exit,e.stream,e.captured,e.captured,e.id);
 when 'link' then
  if e.id is null or r.id is null or r.actual_at is null or not r.camera_enabled or (e.stream,e.generation,e.camera) is distinct from (r.stream,r.generation,r.camera) then raise exception 'Choose a run from the same exit, camera and data stream';end if;
  update disposal.camera_events set run_id=r.id,manual_link=true,disposition='assigned',revision=revision+1 where id=e.id;
 when 'keep_unlogged' then
  if e.id is null or e.disposition not in ('unlogged','unclear','ambiguous') then raise exception 'Choose an unresolved camera event';end if;
  update disposal.camera_events set manual_link=true,run_id=null,disposition='reviewed_unlogged',revision=revision+1 where id=e.id;
 when 'verify_run_count','run_inconclusive' then
  if r.id is null or not r.camera_enabled or r.finished_at is null or now()<r.finished_at+make_interval(mins=>r.match_minutes) then raise exception 'Wait for the matching window to close';end if;
  if p_action='verify_run_count' and ((p->>'count')::integer is null or (p->>'count')::integer<0 or p->>'checked' is distinct from 'true' or
   (p->>'playback_time')::timestamptz is null or (p->>'playback_time')::timestamptz not between r.actual_at-make_interval(mins=>r.match_minutes) and r.finished_at+make_interval(mins=>r.match_minutes)) then raise exception 'Check the full footage and enter the outward playback time within this run window';end if;
 when 'escalate' then if coalesce(r.id,e.id) is null then raise exception 'Choose a run or event';end if;
 else raise exception 'Unknown review action';end case;
 insert into disposal.reviews values(p_op,p_exit,coalesce(r.id,e.run_id),e.id,m.id,who,p_action,why,p||jsonb_build_object('previous',case when e.id is not null then jsonb_build_object('original',e.original_count,'quality',e.quality,'effective_count',e.reviewed_count,'run',e.run_id,'status',e.disposition)
   when r.id is not null then disposal.summary(r) end),clock_timestamp());
end $$;

create function public.ops_disposal_workspace(p_unit uuid,p_day date,p_test boolean) returns jsonb language sql stable security invoker set search_path='' as $$select disposal.workspace(p_unit,p_day,p_test)$$;
create function public.ops_disposal_run(p_id uuid,p_unit uuid,p_action text,p_op uuid,p jsonb) returns jsonb language sql security invoker set search_path='' as $$select disposal.write_run(p_id,p_unit,p_action,p_op,p)$$;
create function public.ops_disposal_setup(p_unit uuid,p_exit uuid,p_action text,p jsonb) returns jsonb language sql security invoker set search_path='' as $$select disposal.configure(p_unit,p_exit,p_action,p)$$;
create function public.ops_disposal_review(p_unit uuid,p_exit uuid,p_action text,p_op uuid,p jsonb) returns void language sql security invoker set search_path='' as $$select disposal.review(p_unit,p_exit,p_action,p_op,p)$$;
create function public.disposal_camera_ingest(p_key text,p jsonb) returns jsonb language sql security invoker set search_path='' as $$select disposal.device(p_key,p)$$;
do $$declare f regprocedure;begin for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where
 (n.nspname='disposal' and p.proname in('retire_config','seed_exit','covered','fits','match_events','camera_tick','summary','event_json','run_json','finish_run','write_run','exit_json','workspace','configure','device','review'))
 or(n.nspname='public' and p.proname in('ops_disposal_workspace','ops_disposal_run','ops_disposal_setup','ops_disposal_review','disposal_camera_ingest'))
 loop execute format('revoke all on function %s from public,anon,authenticated',f);end loop;end$$;
grant execute on function public.ops_disposal_workspace(uuid,date,boolean),disposal.workspace(uuid,date,boolean),public.ops_disposal_run(uuid,uuid,text,uuid,jsonb),disposal.write_run(uuid,uuid,text,uuid,jsonb),
 public.ops_disposal_setup(uuid,uuid,text,jsonb),disposal.configure(uuid,uuid,text,jsonb),public.ops_disposal_review(uuid,uuid,text,uuid,jsonb),disposal.review(uuid,uuid,text,uuid,jsonb) to authenticated;
grant usage on schema disposal to anon;
grant execute on function public.disposal_camera_ingest(text,jsonb),disposal.device(text,jsonb) to anon;

-- Keep test/draft runs out of theft evidence selectors and prevent direct attachment as evidence.
do $$declare old text;patched text;begin
 if to_regprocedure('theft.board_options(uuid,text,date)') is not null then
 old:=pg_get_functiondef('theft.board_options(uuid,text,date)'::regprocedure);
 patched:=replace(old,'where c.unit_id=r.unit_id and c.checked_at','where c.unit_id=r.unit_id and c.stage in (''legacy'',''submitted'') and c.stream<>''test'' and c.checked_at');
 if old=patched then raise exception 'Disposal evidence selector changed';end if;execute patched;
 old:=pg_get_functiondef('theft.review_action(uuid,text,jsonb,integer,uuid)'::regprocedure);
 patched:=replace(old,'from disposal.checks where id=bag and unit_id=u','from disposal.checks where id=bag and unit_id=u and stage in (''legacy'',''submitted'') and stream<>''test''');
 if old=patched then raise exception 'Disposal evidence validation changed';end if;execute patched;
 end if;
end$$;
