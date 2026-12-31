-- Internal planning only. No triggers on case tables, no outbound jobs and no backfill.
create table nte_watch.cycle_log (
 seq bigint generated always as identity primary key,
 notice uuid not null, actor uuid not null, stamp timestamptz not null default clock_timestamp(),
 kind text not null check (kind in ('check','request','approve','decline')),
 target date, reason text, checks text[], track text, special_due date
);
create index cycle_notice_history on nte_watch.cycle_log(notice,seq desc);
alter table nte_watch.cycle_log enable row level security;
revoke all on nte_watch.cycle_log from public,anon,authenticated;
revoke all on sequence nte_watch.cycle_log_seq_seq from public,anon,authenticated;
create trigger immutable_cycle before update or delete on nte_watch.cycle_log
 for each row execute function private.nte_immutable();

-- Read the current scoped board, including the original report date even after reassignment.
-- Only the HR head, in-scope board members and full case handlers can see the review.
create function nte_watch.cycles(who uuid,m text) returns table(
 notice uuid, reported date, original date, effective date, revision bigint,
 events jsonb, pending bigint, requested date, requester uuid, step_key text,
 evidence boolean, coded boolean, open_question boolean, review_fields int,
 signed boolean, approved boolean, special date, route text, flags text[], handler uuid
) language sql stable set search_path='' as $$
 select b.id, nte_watch.day(ir.created_at), nte_watch.day(ir.created_at)+30,
 coalesce(ext.target,nte_watch.day(ir.created_at)+30),coalesce(hist.rev,0),coalesce(hist.items,'[]'::jsonb),
 case when lastx.kind='request' then lastx.seq end,lastx.target,lastx.actor,b.step,
 coalesce(to_jsonb(ir)->>'attachment_urls','') not in ('','[]','{}','null')
 or nullif(btrim(to_jsonb(n)->>'evidence_link'),'') is not null
 or nullif(btrim(to_jsonb(n)->>'employee_response_evidence_url'),'') is not null
 or nullif(btrim(to_jsonb(r)->>'supporting_document_url'),'') is not null or b.evidence_done is not null,
 coalesce(to_jsonb(n)->>'discipline_code_ids','') not in ('','[]','{}','null'),
 b.outstanding is not null,
 (select count(*)::int from unnest(array['facts','policy','findings','reasons','decision','evidence','explanation','circumstances','legalBasis']) k
 where nullif(btrim(to_jsonb(r)->'review_fields'->>k),'') is not null),
 b.acknowledged is not null,b.approved is not null,ck.special_due,coalesce(ck.track,'Unscreened'),coalesce(ck.checks,'{}'),b.hr
 from nte_watch.board b
 join public.incident_reports ir on ir.id=b.incident
 join public.ntes n on n.id=b.id
 left join public.resolutions r on r.id=b.resolution_id
 left join lateral (select max(l.seq) rev,jsonb_agg(jsonb_build_object(
  'at',l.stamp,'kind',l.kind,'target',l.target,'reason',l.reason,'track',l.track,'due',l.special_due,
  'checks',l.checks,'mine',l.actor=who) order by l.seq desc) items
  from nte_watch.cycle_log l where l.notice=b.id) hist on true
 left join lateral (select l.* from nte_watch.cycle_log l where l.notice=b.id and l.kind='check' order by seq desc limit 1) ck on true
 left join lateral (select l.* from nte_watch.cycle_log l where l.notice=b.id and l.kind<>'check' order by seq desc limit 1) lastx on true
 left join lateral (select l.target from nte_watch.cycle_log l where l.notice=b.id and l.kind='approve' order by seq desc limit 1) ext on true
 where b.stage not in ('closed','implementation') and b.decision_sent is null and b.delivered is null
 and nte_watch.visible(who,m,b) and (m in ('head','board') or b.full_id=who)
 and not coalesce(who=any(ir.involved_employee_ids),false)
$$;

create function nte_watch.cycle_api(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 who uuid:=public.current_hris_user_id(); m text:=nte_watch.mode(who);
 cmd text:=p->>'action'; nid uuid:=(p->>'id')::uuid; x record;
 d date:=nte_watch.today(); proposed date; checked text[]; why text:=p->>'reason'; track text:=p->>'track';
begin
 if auth.uid() is null or who is null or m is null or m not in ('head','board','staff') then
   raise exception 'Not permitted' using errcode='42501';
 end if;
 if cmd='list' then
   return jsonb_build_object('today',d,'actor',who,'holidays',
    (select coalesce(jsonb_agg(distinct date),'[]') from public.holidays where date is not null),
    'rows',(select coalesce(jsonb_agg((to_jsonb(v)-'requester') ||
     jsonb_build_object('can_decide',coalesce(m in ('head','board') and v.pending is not null and v.requester<>who,false))),'[]')
     from nte_watch.cycles(who,m) v));
 end if;
 if nid is null or cmd is null or cmd not in ('request','approve','decline','check') then raise exception 'Invalid review'; end if;
 perform pg_advisory_xact_lock(hashtextextended('nte-cycle-'||nid,0));
 select * into x from nte_watch.cycles(who,m) where notice=nid;
 if not found or x.revision is distinct from (p->>'revision')::bigint
   or x.step_key is distinct from p->>'step' or x.handler is distinct from (p->>'handler')::uuid then
   raise exception 'Case unavailable or changed. Refresh first.';
 end if;
 if cmd='check' then
   if track is null or track not in ('Unscreened','Ordinary','Urgent review','Special deadline','Preventive suspension')
    or jsonb_typeof(p->'checks') is distinct from 'array' then raise exception 'Invalid checklist';end if;
   select coalesce(array_agg(distinct v),'{}') into checked from jsonb_array_elements_text(p->'checks') v;
   if array_position(checked,null) is not null or not checked <@ array['assignment','policy','service','evidence','response','hearing','findings','review'] then
     raise exception 'Invalid checklist'; end if;
   if track in ('Special deadline','Preventive suspension') then
     proposed:=(p->>'due')::date;
     if proposed is null or not isfinite(proposed) then raise exception 'Enter verified deadline';end if;
   end if;
   insert into nte_watch.cycle_log(notice,actor,kind,checks,track,special_due)
    values(nid,who,cmd,checked,track,proposed);
 elsif cmd='request' then
   proposed:=(p->>'target')::date;
   if x.pending is not null or x.effective is null or x.reported>d or x.route<>'Ordinary'
     or proposed is null or not isfinite(proposed) or proposed<=greatest(x.effective,d)
     or why is null or why not in ('CCTV','Witnesses','Financial audit','Employee request','Conference','Legal review','Management review','Other evidence')
     then raise exception 'Check screening, pending request, date and reason';end if;
   insert into nte_watch.cycle_log(notice,actor,kind,target,reason) values(nid,who,cmd,proposed,why);
 else
   if m not in ('head','board') or x.pending is null or x.requester=who
    or (cmd='approve' and (x.requested<=d or x.route<>'Ordinary')) then raise exception 'Independent review required';end if;
   insert into nte_watch.cycle_log(notice,actor,kind,target,reason)
    values(nid,who,cmd,x.requested,case when cmd='approve' then 'Extension approved' else 'Original plan retained' end);
 end if;
 return jsonb_build_object('saved',true);
end $$;
create function public.nte_cycle(p_data jsonb) returns jsonb language sql security invoker set search_path=''
 as $$select nte_watch.cycle_api(p_data)$$;
revoke all on function nte_watch.cycles(uuid,text),nte_watch.cycle_api(jsonb),public.nte_cycle(jsonb) from public,anon,authenticated;
grant execute on function nte_watch.cycle_api(jsonb),public.nte_cycle(jsonb) to authenticated;
notify pgrst,'reload schema';
