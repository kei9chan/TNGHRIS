-- Monitoring is a projection of existing notices, receipts, correspondence and NOD.
-- Only the assignment, follow-up journal, private inbox and internal targets are new.
create schema nte_watch;
revoke all on schema nte_watch from public, anon, authenticated;
grant usage on schema nte_watch to authenticated;
create table nte_watch.owners (
 notice uuid primary key references public.ntes(id), person uuid not null references public.hris_users(id),
 since timestamptz not null, changed_by uuid not null
);
create index on nte_watch.owners(person);
create table nte_watch.targets (
 stage text primary key, remind int not null check(remind between 1 and 365),
 escalate int not null check(escalate between 2 and 730 and escalate>remind)
);
insert into nte_watch.targets values ('approval',1,2),('service',1,2),('evidence',2,3),
 ('decision',2,3),('review',1,2),('delivery',1,2),('followup',1,3);
create table nte_watch.journal (
 seq bigint generated always as identity primary key, notice uuid references public.ntes(id),
 step text, kind text not null, actor uuid, target uuid, stamp timestamptz not null default clock_timestamp(),
 due timestamptz, body jsonb not null default '{}', batch uuid, token text unique
);
create index on nte_watch.journal(notice,step,kind,seq desc);
create index on nte_watch.journal(batch,target);
create index on nte_watch.journal(target,kind,stamp);
create table nte_watch.mail (
 id uuid primary key default gen_random_uuid(), person uuid not null, batch uuid not null, title text not null,
 summary text, sent timestamptz not null default clock_timestamp(), opened timestamptz,
 unique(person,batch)
);
create index on nte_watch.mail(person,sent desc);
create table nte_watch.jobs (slot text primary key, ran timestamptz default clock_timestamp());
alter table nte_watch.owners enable row level security;
alter table nte_watch.targets enable row level security;
alter table nte_watch.journal enable row level security;
alter table nte_watch.mail enable row level security;
alter table nte_watch.jobs enable row level security;
create trigger immutable_journal before update or delete on nte_watch.journal for each row execute function private.nte_immutable();

create function nte_watch.today() returns date language sql stable set search_path='' as $$
 select (now() at time zone 'Asia/Manila')::date
$$;
create function nte_watch.day(t timestamptz) returns date language sql immutable set search_path='' as $$
 select (t at time zone 'Asia/Manila')::date
$$;
create function nte_watch.eod(d date) returns timestamptz language sql immutable set search_path='' as $$
 select (d+time '23:59:59.999999') at time zone 'Asia/Manila'
$$;
create function nte_watch.business_due(starting date, days int) returns timestamptz language plpgsql stable set search_path='' as $$
declare d date:=starting; left_days int:=days;
begin
 while left_days>0 loop
   d:=d+1;
   if extract(isodow from d)<6 and not exists(select from public.holidays h where h.date=d) then left_days:=left_days-1; end if;
 end loop;
 return nte_watch.eod(d);
end $$;
create function nte_watch.timestamp_or_null(s text) returns timestamptz language plpgsql stable strict set search_path='' as $$
begin
 if s ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T]' then return s::timestamptz; end if;
 return null;
exception when invalid_datetime_format or datetime_field_overflow then return null;
end $$;

create function nte_watch.mode(who uuid) returns text language sql stable set search_path='' as $$
 select case when exists(select from private.effective_role_ids(who) where role_id='Board of Director') then 'board'
   when who=private.evaluation_hr_head() then 'head'
   when private.nte_service_mode(who) in ('manager','staff') then 'staff' end
 from public.hris_users h join auth.users u on u.id=h.auth_user_id where h.id=who and h.status='Active'
 and not coalesce(h.is_duplicate,false) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
$$;
create function nte_watch.unit_ok(who uuid, mode text, bu uuid) returns boolean language sql stable set search_path='' as $$
 select mode in ('head','board') and operations_private.role_unit(who,bu,
  case mode when 'board' then array['Board of Director'] else array['HR Manager'] end)
$$;

-- Capture evidence close times going forward. A reply and a review are different events.
create function nte_watch.question_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into nte_watch.journal(notice,kind,actor,body)
 select n.id,'evidence_'||new.state,public.current_hris_user_id(),
    jsonb_build_object('question',new.id,'previous',old.state,'current',new.state)
 from public.ntes n where n.incident_report_id=new.case_id;
 return new;
end $$;
create trigger monitor_evidence after update of state on case_correspondence.questions
 for each row when (new.state is distinct from old.state) execute function nte_watch.question_event();

-- Use actual stage transitions only. One row per NTE, including legacy notices.
create view nte_watch.facts as
with history as (
 select e.nte_id,
 min(e.occurred_at) filter(where e.event='Status changed' and e.details->>'to'='Issued') issued,
 max(e.occurred_at) filter(where e.event='Status changed' and e.details->>'to'='Approved') approved,
 max(e.occurred_at) filter(where e.event='Status changed' and e.details->>'to'='PendingApproval') submitted,
 max(e.occurred_at) filter(where e.event='Status changed' and e.details->>'to' in ('Closed','Rejected')) closed,
 max(e.occurred_at) filter(where e.event='For Notice of Decision Drafting') ready,
 max(e.occurred_at) filter(where e.event='Notice of Decision: submit') reviewed,
 max(e.occurred_at) filter(where e.event='Notice of Decision: reject') returned,
 min(e.occurred_at) filter(where e.event='Notice of Decision: save') prepared,
 min(e.occurred_at) filter(where e.event in ('Employee confirmed receipt','Signed in person on HR device','Employee acknowledgment recorded by HR')) acknowledged,
 max(e.occurred_at) last_event
 from private.nte_case_events e group by e.nte_id
), approvals as (
 select a.nte_id,min(a.assigned_at) submitted,
 case when bool_and(a.status='Approved') then max(a.actioned_at) end approved,
 (array_agg(a.approver_user_id order by a.route_step nulls last,a.assigned_at,a.approver_user_id)
  filter(where a.status='Pending'))[1] reviewer,
 max(a.actioned_at) last_action
 from public.nte_approvals a where a.is_required and a.status in ('Approved','Pending') group by a.nte_id
), evidence as (
 select q.case_id, min(q.created_at) requested,
 min(q.created_at) filter(where q.state in ('awaiting','received')) outstanding,
 min(q.deadline) filter(where q.state='awaiting') deadline,
 (array_agg(q.recipient order by q.created_at) filter(where q.state='awaiting'))[1] recipient,
 (array_agg(q.kind order by q.created_at) filter(where q.state='awaiting'))[1] kind,
 case when bool_and(q.state in ('closed','reviewed') and j.done is not null) then max(j.done) end done,
 max(q.replied_at) replied, min(q.replied_at) filter(where q.state='received') review_since
 from case_correspondence.questions q left join
 (select qid,max(done) done from (
    select body->>'question' qid,stamp done from nte_watch.journal where kind in ('evidence_closed','evidence_reviewed')
    union all
    select new_value->>'question',created_at from case_correspondence.audit where action in ('reviewed','resolve')
   ) dates group by qid) j on j.qid=q.id::text group by q.case_id
), base as (
 select n.id,private.nte_reference(n) ref,coalesce(n.approval_version,1) ver,n.recipient_employee_id subject,
 n.recipient_name_snapshot employee,n.status::text status,n.created_at created,n.incident_report_id incident,
 ir.business_unit_id bu,coalesce(b.name,'Unspecified business unit') unit,
 coalesce(h.submitted,a.submitted) submitted,coalesce(h.approved,a.approved) approved,
 coalesce(wh.sent,h.issued) sent, n.revision_requested_at revised,
 r.received_at served,coalesce(h.acknowledged,case when r.method='Employee acknowledgment' then r.received_at end) acknowledged,
 r.method,r.recorded_by, n.response_date reply,
 case when r.deadline_exclusive is not null then r.deadline_exclusive-interval '1 microsecond' else n.response_deadline end reply_due,
 coalesce(r.closed_at,h.ready) window_closed,ev.requested,ev.outstanding,ev.done evidence_done,
 review_log.investigated,ev.deadline evidence_due,ev.recipient evidence_owner,ev.kind evidence_kind,ev.review_since,
 case when ev.outstanding is null and coalesce(h.ready,r.closed_at) is not null
  and (ev.requested is null or ev.done is not null)
  then greatest(h.ready,r.closed_at,ev.done,review_log.investigated) end ready,
 h.prepared,h.reviewed,h.returned,d.status nod_status,d.sent_to_employee_at decision_sent,
 case when d.status in ('Approved','Issued','Pending Acknowledgement','Acknowledged','Closed') then coalesce(ap.done,d.decision_date) end decision_approved,
 least(im.decision_service_at,d.employee_acknowledged_at) delivered,d.employee_acknowledged_at decision_ack,
 case when n.status::text in ('Closed','Rejected') then coalesce(n.closed_at,h.closed) end closed,
 greatest(n.created_at,h.last_event,a.last_action,ev.replied,ev.requested,ev.done,d.sent_to_employee_at,d.employee_acknowledged_at,im.decision_service_at) last_event,
 case when n.status::text='PendingApproval' then a.reviewer end reviewer,ap.approvers,
 coalesce(a.last_action,a.submitted) reviewer_since,
 (f.nte_id is not null or (r.nte_id is null and n.receipt_recorded_at is null and n.response_date is null and d.id is null
   and n.status::text in ('Issued','Hearing Scheduled') and (progress.sent>=3 or progress.attempt_days>=3))) is true personal,
 coalesce(progress.service_due,nte_watch.day(f.required_at)) personal_day,
 sa.assignee service_id, sa.assigned_at service_since,coalesce(sa.revision,0) revision,o.person full_id,o.since full_since,
 n.receipt_recorded_at,r.nte_id receipt_id, d.id resolution_id, im.status implementation
 from public.ntes n left join public.incident_reports ir on ir.id=n.incident_report_id
 left join public.business_units b on b.id=ir.business_unit_id
 left join history h on h.nte_id=n.id left join approvals a on a.nte_id=n.id
 left join lateral (select min(nte_watch.timestamp_or_null(x->>'timestamp')) sent
    from jsonb_array_elements(case when jsonb_typeof(n.workflow_history)='array' then n.workflow_history else '[]' end) x
    where x->>'newStatus'='Issued') wh on true
 left join private.nte_receipts r on r.nte_id=n.id
 left join evidence ev on ev.case_id=n.incident_report_id
 left join (select case_id,max(created_at) investigated from case_correspondence.audit
    where action='Ready for Endorsement' group by case_id) review_log on review_log.case_id=n.incident_report_id
 left join lateral (select x.* from public.resolutions x where x.nte_id=n.id
   or (x.nte_id is null and x.incident_report_id=n.incident_report_id and x.employee_id=n.recipient_employee_id)
   order by (x.nte_id is not null) desc,x.created_at desc limit 1) d on true
 left join lateral (select array_agg((s->>'userId')::uuid) filter(where s->>'status'='Pending' and s->>'userId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') approvers,
   max(nte_watch.timestamp_or_null(s->>'timestamp')) filter(where s->>'status'='Approved') done
   from jsonb_array_elements(case when jsonb_typeof(d.approver_steps)='array' then d.approver_steps else '[]' end) s) ap on true
 left join private.nte_implementation im on im.resolution_id=d.id
 left join private.nte_formal_service f on f.nte_id=n.id and f.version=coalesce(n.approval_version,1) and f.completed_at is null
 left join private.nte_ack_progress(nte_watch.today()) progress on progress.nte_id=n.id and progress.version=coalesce(n.approval_version,1)
 left join private.nte_service_assignments sa on sa.nte_id=n.id and sa.version=coalesce(n.approval_version,1)
 left join nte_watch.owners o on o.notice=n.id
), classified as (
 select b.*,case
  when status in ('Closed','Rejected') then 'closed'
  when status in ('Draft','PendingApproval') then 'approval'
  when personal then 'service'
  when status='Approved' or (receipt_id is null and receipt_recorded_at is null and reply is null and resolution_id is null and status in ('Issued','Hearing Scheduled')) then 'service'
  when delivered is not null then 'implementation'
  when decision_sent is not null or nod_status in ('Issued','Approved','Pending Acknowledgement','Acknowledged') then 'delivery'
  when nod_status='Pending Approval' then 'review'
  when window_closed is null and resolution_id is null and (reply_due is not null or served is not null) then 'explanation'
  when outstanding is not null then 'evidence'
  when window_closed is not null or resolution_id is not null then 'decision'
  else 'check' end stage
 from base b
)
select c.*,case stage when 'approval' then case when status='Draft' then coalesce(revised,created) else submitted end
 when 'service' then case when status='Approved' then approved else sent end
 when 'explanation' then served when 'evidence' then outstanding
 when 'decision' then ready when 'review' then reviewed
 when 'delivery' then coalesce(decision_sent,decision_approved) when 'implementation' then delivered when 'closed' then closed end started,
 case when stage='service' then coalesce(service_id,full_id) else full_id end assigned,
 case when stage='service' and service_id is not null then service_since else full_since end assigned_at
from classified c;

create view nte_watch.queue as
with f as materialized(select * from nte_watch.facts),
valid as materialized (
 select * from private.nte_service_eligible_pairs(
  array(select distinct assigned from f where assigned is not null),array(select id from f where assigned is not null))
), assigned as (
 select f.*,v.staff_id hr,owner.full_name owner,
  case when stage='explanation' then case when reply is null then 'Employee' else 'Reply window' end
   when stage='service' and status<>'Approved' and not personal then 'Employee'
   when stage='evidence' and evidence_owner is not null then case evidence_kind when 'manager' then 'BU manager' else 'Evidence provider' end
   when stage='review' then 'Decision approver'
   when stage='approval' and status='PendingApproval' then 'NTE approver'
   when stage='closed' then 'Closed'
   when stage='implementation' and implementation ilike '%finance%' then 'Finance'
   when stage='implementation' and implementation ilike '%ATD Pending%' then 'Employee'
   else 'Assigned HR' end party,
  case when stage='explanation' then case when reply is null then 'Monitor the employee reply deadline' else 'Wait for the response window to close' end
   when stage='approval' then case when status='Draft' then 'Complete or revise the notice' else 'Review the pending NTE approval' end
   when stage='service' then case when status='Approved' then 'Issue the approved notice' when personal then 'Serve in person and record the date and proof' else 'Check electronic receipt and service requirements' end
   when stage='evidence' then case when evidence_owner is null then 'Review the evidence received' else 'Follow up on the open evidence request' end
   when stage='review' then 'Review the submitted decision'
   when stage='decision' then case when ready is null then 'Verify decision readiness and missing dates' else 'Review findings and prepare the decision' end
   when stage='delivery' then 'Confirm delivery and record proof of decision service'
   when stage='implementation' then coalesce(implementation,'Verify implementation and authorized closure')
   when stage='closed' then 'Review the case history' else 'Verify missing workflow records' end next_action,
  case when stage='explanation' then reply_due
       when stage='evidence' then least(evidence_due,nte_watch.eod(nte_watch.day(started)+t.remind))
       else nte_watch.eod(nte_watch.day(started)+t.remind) end original_due,
  case when stage='explanation' then reply_due else nte_watch.eod(nte_watch.day(started)+t.escalate) end threshold,
  concat(ver,':',stage,':',extract(epoch from started),':',case when stage='service' then personal::text end) step,
  nte_watch.today()-nte_watch.day(started) days
 from f left join valid v on v.notice_id=f.id and v.staff_id=f.assigned
 left join (select id,full_name from public.hris_users) owner on owner.id=v.staff_id left join nte_watch.targets t using(stage)
)
select a.*,
  case when party in ('Decision approver','NTE approver') then
    case when private.evaluation_hr_head()=a.reviewer or private.evaluation_hr_head()=any(a.approvers) then 'HR Head review'
         when exists(select from public.user_roles ur where ur.is_active and ur.role_id='Board of Director'
           and (ur.user_id=a.reviewer or ur.user_id=any(a.approvers))) then 'BOD approval' else party end
    when stage='explanation' then 'Employee explanation'
    when party='BU manager' then 'BU manager evidence' else party end waiting_for,
  case party when 'Assigned HR' then owner when 'NTE approver' then reviewer_name.full_name
    when 'Decision approver' then (select string_agg(h.full_name,', ' order by h.full_name) from public.hris_users h where h.id=any(a.approvers))
    when 'BU manager' then provider.full_name when 'Evidence provider' then provider.full_name end responsible,
  case when party='Assigned HR' and hr is not null and started is not null then greatest(assigned_at,started,case when stage='evidence' then review_since end)
    when party='NTE approver' then reviewer_since else started end responsible_since,
  case when stage='explanation' and reply is not null then null else original_due end deadline
from assigned a left join public.hris_users reviewer_name on reviewer_name.id=a.reviewer
left join public.hris_users provider on provider.id=a.evidence_owner;

-- Measure only completed, chronological stage pairs. Never impute a missing date.
create function nte_watch.within_target(a timestamptz,b timestamptz,k text) returns boolean
 language sql stable strict set search_path='' as $$
 select nte_watch.day(b)<=nte_watch.day(a)+t.remind from nte_watch.targets t where t.stage=k and b>=a
$$;
create view nte_watch.board as
with q as materialized(select * from nte_watch.queue),
j as materialized (
 select l.*,q.step current_step,q.hr, q.assigned_at, q.stage,
   lead(l.body->>'status') over (partition by l.notice,l.step,l.target,l.kind order by seq) next_status,
   lead(l.stamp) over (partition by l.notice,l.step,l.target,l.kind order by seq) replaced
 from nte_watch.journal l join q on q.id=l.notice
), activity as (
 select notice,max(stamp) filter(where kind not in ('read','ack','automatic','escalation','missed','summary')) last_change,
  max(stamp) filter(where kind='request') last_request,
  count(*) filter(where kind='request') bumps,count(*) filter(where kind='block') blocks,
  count(*) filter(where kind='missed') misses,
  count(*) filter(where kind='response' and due is not null) commitments,
  count(*) filter(where kind='response' and due is not null and replaced is not null and replaced<=due
   and next_status='Completed') met,
  sum((body->>'hours')::numeric) filter(where kind='response' and body ? 'hours') reply_hours,
  count(*) filter(where kind='response' and body ? 'hours') replies,
  max(stamp) filter(where kind='request' and step=current_step and target=hr and stamp>=assigned_at) requested_update,
  max(due) filter(where kind='request' and step=current_step and target=hr and stamp>=assigned_at and replaced is null) response_due,
  max(stamp) filter(where kind='response' and step=current_step and target=hr and stamp>=assigned_at) responded,
  max(stamp) filter(where kind='ack' and step=current_step and target=hr and stamp>=assigned_at) acknowledged_update,
  max(stamp) filter(where kind='read' and step=current_step and target=hr and stamp>=assigned_at) seen,
  max(due) filter(where kind='response' and step=current_step and target=hr and stamp>=assigned_at and replaced is null) promised,
  max(stamp) filter(where kind='escalation' and step=current_step) escalated_at,
  max(stamp) filter(where kind='missed' and step=current_step) missed_at,
  max(stamp) filter(where kind='resolve' and step=current_step) resolved,
  max(stamp) filter(where kind='block' and step=current_step) blocked_at,
  (array_agg(body order by seq desc) filter(where kind='block' and step=current_step))[1] blocker,
  (array_agg(body order by seq desc) filter(where kind='response' and step=current_step and target=hr and stamp>=assigned_at))[1] update_body
 from j group by notice
)
select q.*,a.last_request,a.acknowledged_update,a.responded,a.requested_update,a.seen,a.response_due,a.promised,
 a.escalated_at,a.blocked_at,a.resolved,a.update_body,
 case when a.blocked_at>coalesce(a.resolved,'-infinity') then a.blocker end blocker,
 coalesce(a.requested_update>coalesce(a.responded,'-infinity'),false) unanswered,
 (q.stage<>'closed' and (a.missed_at is not null or coalesce(a.promised<now(),false))) missed,
 greatest(q.last_event,a.last_change) last_activity,
 coalesce(a.bumps,0) bumps,coalesce(a.blocks,0) blocks,coalesce(a.commitments,0) commitments,
 coalesce(a.met,0) met,
 coalesce(a.misses,0)+case when a.promised<now() and not exists(select from j where notice=q.id and step=q.step and target=q.hr and kind='missed' and due=a.promised) then 1 else 0 end misses,a.reply_hours,a.replies,
 case when q.status='Closed' and q.closed is not null and q.submitted is not null and q.approved is not null
  and q.sent is not null and q.served is not null and q.ready is not null and q.reviewed is not null
  and q.decision_approved is not null and q.decision_sent is not null and q.delivered is not null
  and (q.requested is null or q.evidence_done is not null) then
   nte_watch.within_target(q.submitted,q.approved,'approval')
   and nte_watch.within_target(q.approved,q.sent,'service')
   and nte_watch.within_target(q.sent,q.served,'service')
   and (q.requested is null or nte_watch.within_target(q.requested,q.evidence_done,'evidence'))
   and nte_watch.within_target(q.ready,q.reviewed,'decision')
   and nte_watch.within_target(q.reviewed,q.decision_approved,'review')
   and nte_watch.within_target(q.decision_sent,q.delivered,'delivery')
  end on_target,
 coalesce(q.deadline<now(),false) stage_late,
 (q.stage<>'closed' and (coalesce(q.deadline<now(),false) or coalesce(a.promised<now(),false)
 or coalesce(a.requested_update>coalesce(a.responded,'-infinity') and a.response_due<now(),false))) overdue
from q left join activity a on a.notice=q.id;

create function nte_watch.visible(who uuid,m text,b nte_watch.board) returns boolean language sql stable set search_path='' as $$
 select who is not null and b.subject is distinct from who and
  (nte_watch.unit_ok(who,m,b.bu) or (m='staff' and b.hr=who and (b.full_id=who or b.stage='service' and b.service_id=who)))
$$;
create function nte_watch.snapshot(b nte_watch.board,who uuid,m text) returns jsonb language sql stable set search_path='' as $$
 select jsonb_strip_nulls((to_jsonb(b)-
  array['subject','service_id','full_id','assigned','recorded_by','reviewer','approvers','evidence_owner','receipt_id','resolution_id'])-
  case when m='staff' then array['bumps','blocks','met','on_target','reply_hours','replies','misses','commitments','reviewer_since'] else array[]::text[] end -
  case when m='staff' and b.full_id is distinct from who then
  array['incident','implementation','investigated','last_request','last_activity','requested','evidence_done','outstanding','reviewed','decision_ack','decision_sent','decision_approved',
  'evidence_due','review_since','reply_due','reply','nod_status','ready','window_closed','method','decision_approved','evidence_kind',
  'delivered','prepared','returned','receipt_recorded_at','last_event','submitted','approved','revised','acknowledged'] else array[]::text[] end
  || jsonb_build_object('limited',m='staff' and b.full_id is distinct from who,
    'last_request',case when m='staff' then b.requested_update else b.last_request end,
    'blocker',case when m='staff' and b.blocker is not null and b.blocked_at<b.assigned_at then
      jsonb_build_object('category',b.blocker->>'category','review',b.blocker->>'review','identified',b.blocker->>'identified')
       else b.blocker end,
    'can_record',b.stage='service' and b.status<>'Approved' and (m='head' or b.hr=who) and private.nte_service_eligible(who,b.id),
    'staff_late',coalesce(b.stage_late and b.party='Assigned HR' and b.assigned_at<=b.deadline and b.blocker is null,false)
      or coalesce(b.unanswered and b.response_due<now(),false) or coalesce(b.promised<now(),false)))
$$;
-- The personal service role may present the issued document and record an attempt.
-- It does not imply read access to case files, replies or the decision.
create function nte_watch.task(who uuid,nid uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.ntes n
  left join private.nte_service_assignments a on a.nte_id=n.id and a.version=coalesce(n.approval_version,1)
  left join nte_watch.owners o on o.notice=n.id
  where n.id=nid and coalesce(a.assignee,o.person)=who and private.nte_service_eligible(who,nid)
    and private.nte_is_published(nid) and n.status::text<>'Closed' and (
     (n.receipt_recorded_at is null and not exists(select from private.nte_receipts r where r.nte_id=n.id))
     or exists(select from private.nte_formal_service f where f.nte_id=n.id and f.version=coalesce(n.approval_version,1) and f.completed_at is null)))
$$;
-- Keep the prior permission checks as a ceiling, including the original subject
-- and approval paths. Do not infer an assignment from global HR membership.
create function nte_watch.staff_gate(who uuid,nid uuid) returns boolean language sql stable set search_path='' as $$
 select case when not exists(select from public.hris_users h join auth.users u on u.id=h.auth_user_id
   where h.id=who and h.status='Active' and not coalesce(h.is_duplicate,false)
   and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) then false
 when nte_watch.mode(who) is distinct from 'staff' then true else
 exists(select from public.ntes n where n.id=nid and (
  n.recipient_employee_id=who or (n.issued_by_user_id=who and n.status::text in ('Draft','PendingApproval')) or
  exists(select from public.nte_approvals a where a.nte_id=n.id and a.approver_user_id=who and a.status in ('Pending','Approved')) or
  (exists(select from nte_watch.owners o where o.notice=nid and o.person=who) and private.nte_service_eligible(who,nid))))
 end
$$;

CREATE OR REPLACE FUNCTION private.can_view_nte(p_nte_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select auth.uid() is not null and nte_watch.staff_gate(public.current_hris_user_id(),p_nte_id) and exists (
 select 1 from public.ntes n left join public.incident_reports ir on ir.id=n.incident_report_id
 where n.id=p_nte_id and (
 (n.recipient_employee_id=public.current_hris_user_id() and private.nte_is_published(n.id))
 or (n.recipient_employee_id<>public.current_hris_user_id() and (
 n.issued_by_user_id=public.current_hris_user_id()
 or ir.assigned_to_id=public.current_hris_user_id()
 or exists(select 1 from public.nte_approvals a where a.nte_id=n.id and a.approver_user_id=public.current_hris_user_id())
 or (private.can_issue_nte() and private.can_access_incident_for_nte(n.incident_report_id,n.recipient_employee_id))
 or (public.has_feature_permission('NTEs','view') and private.bod_can_view_incident(n.incident_report_id))
 ))));
$function$
;
CREATE OR REPLACE FUNCTION public.get_nte_document_archive(p_nte_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.ntes; pdf text;
begin
 if auth.uid() is null or not (private.can_view_nte(p_nte_id) or nte_watch.task(public.current_hris_user_id(),p_nte_id)) or not private.nte_is_published(p_nte_id) then raise exception 'Issued NTE unavailable' using errcode='42501'; end if;
 select * into strict n from public.ntes where id=p_nte_id;
 select a.pdf into pdf from private.nte_document_archive a where a.nte_id=n.id and a.version=coalesce(n.approval_version,1);
 return jsonb_build_object('number',private.nte_reference(n),'version',coalesce(n.approval_version,1),'pdf',pdf,'html',case when pdf is null then n.body end);
end $function$
;
CREATE OR REPLACE FUNCTION private.nte_proof_access(p text, writing boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare nid uuid; actor uuid:=public.current_hris_user_id();
begin
 if auth.uid() is null or split_part(p,'/',1) !~ '^[a-fA-F0-9-]{36}$' then return false;end if;
 nid:=split_part(p,'/',1)::uuid;
 if not private.nte_is_published(nid) then return false;end if;
 if writing then return private.nte_service_can_record(nid) and split_part(p,'/',2)=auth.uid()::text; end if;
 return private.can_view_nte(nid) and exists(select from public.ntes n join private.nte_service_attempts a on a.nte_id=n.id where n.id=nid and a.attachment=p and n.recipient_employee_id<>actor);
exception when invalid_text_representation then return false;
end $function$
;

create or replace function private.nte_service_can_record(p_nte uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (nte_watch.task(public.current_hris_user_id(),p_nte) or
  (nte_watch.mode(public.current_hris_user_id())='head' and private.can_view_nte(p_nte)
    and private.nte_service_eligible(public.current_hris_user_id(),p_nte)))
$$;
create function nte_watch.guard(nid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and nte_watch.staff_gate(public.current_hris_user_id(),nid)
$$;
create policy nte_assignment_read on public.ntes as restrictive for select to authenticated using (nte_watch.guard(id));
create policy nte_assignment_edit on public.ntes as restrictive for update to authenticated
 using (nte_watch.guard(id)) with check (nte_watch.guard(id));
create policy nod_assignment_read on public.resolutions as restrictive for select to authenticated
 using (nte_id is null or nte_watch.guard(nte_id));
-- The same protection applies to original IR case correspondence when an NTE exists.
create or replace function case_correspondence.manage(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select case_correspondence.active() and private.can_access_incident_for_nte(p_id,null)
 and public.attendance_incident_readable(p_id)
 and exists(select 1 from public.incident_reports r where r.id=p_id and not(public.current_hris_user_id()=any(coalesce(r.involved_employee_ids,'{}'::uuid[]))))
 and (private.can_issue_nte() or (private.user_can_handle_incident_case(public.current_hris_user_id()) and public.has_feature_permission('IncidentReports','manage')))
 and not exists(select from public.ntes n where n.incident_report_id=p_id and not nte_watch.staff_gate(public.current_hris_user_id(),n.id))
$$;
CREATE OR REPLACE FUNCTION private.nte_service_worklist()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := public.current_hris_user_id();
  mode text := case nte_watch.mode(actor) when 'head' then 'manager' when 'staff' then 'staff' when 'board' then 'monitor' end;
  roster_ids uuid[] := '{}';
  result jsonb;
begin
  if auth.uid() is null or mode is null then
    return jsonb_build_object('mode','none','cases','[]'::jsonb,'staff','[]'::jsonb);
  end if;
  if mode = 'manager' then
    select array(select distinct ur.user_id from public.user_roles ur
      where ur.is_active and ur.role_id in ('HR Manager','HR Staff')) into roster_ids;
  end if;

  with due as materialized (
    select (v->>'id')::uuid id, (v->>'serviceDays')::int days, (v->>'ageDays')::int age
    from jsonb_array_elements(private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) v
  ), ids as (
    select id from due union
    select r.nte_id from private.nte_receipts r join public.ntes n on n.id=r.nte_id
    where r.received_at >= now()-interval '30 days' and (
      r.proof like 'Served personally — %' or exists(select from private.nte_formal_service f where f.nte_id=r.nte_id) or exists(select from private.nte_service_assignments a
        where a.nte_id=n.id and a.version=coalesce(n.approval_version,1)))
  ), candidates as materialized (
    select n.id, coalesce(n.approval_version,1) as version, coalesce(a.revision,0) as revision,
      private.nte_reference(n) as nte_number, n.recipient_name_snapshot, n.recipient_employee_id, i.business_unit_id,
      coalesce(b.name,'Unspecified business unit') as unit, due.days, due.age,
      a.assignee, owner.full_name as owner_name, a.reminded_at, case when due.id is null then r.received_at end received_at,
      (r.nte_id is not null and due.id is null) as has_receipt, recorder.full_name as recorded_by, r.method, tj.state as telegram_state
    from ids join public.ntes n on n.id=ids.id join public.incident_reports i on i.id=n.incident_report_id
    left join public.business_units b on b.id=i.business_unit_id left join due on due.id=n.id
    left join private.nte_receipts r on r.nte_id=n.id
    left join private.nte_service_assignments a on a.nte_id=n.id and a.version=coalesce(n.approval_version,1)
    left join public.hris_users owner on owner.id=a.assignee left join public.hris_users recorder on recorder.id=r.recorded_by
    left join telegram_private.jobs tj on tj.user_id=n.recipient_employee_id and tj.event_key='nte-service-link:'||a.employee_command
    where n.recipient_employee_id<>actor and (mode<>'staff' or a.assignee=actor)
  ), visible as materialized (
    -- Keep the existing case visibility and publication checks, limited to service candidates.
    select c.* from candidates c where private.nte_is_published(c.id) and (
     (mode='staff' and nte_watch.task(actor,c.id)) or (mode<>'staff' and private.can_view_nte(c.id)
      and nte_watch.unit_ok(actor,nte_watch.mode(actor),c.business_unit_id)))
  ), eligible as materialized (
    select e.* from private.nte_service_eligible_pairs(array_append(roster_ids,actor),array(select id from visible)) e
    where mode in ('manager','staff')
  ), work as materialized (
    select v.* from visible v where mode='monitor'
      or exists(select from eligible e where e.staff_id=actor and e.notice_id=v.id)
  ), roster as (
    select h.id, h.full_name, jsonb_agg(w.id order by w.id) as notices
    from eligible e join work w on w.id=e.notice_id join public.hris_users h on h.id=e.staff_id
    where mode='manager' and h.id=any(roster_ids) and w.received_at is null
    group by h.id,h.full_name
  )
  select jsonb_build_object('mode',mode,
    'cases',coalesce((select jsonb_agg(jsonb_build_object(
      'id',w.id,'version',w.version,'revision',w.revision,'number',w.nte_number,'employee',w.recipient_name_snapshot,
      'recipient',case when mode<>'staff' then w.recipient_employee_id end,'unitId',w.business_unit_id,'unit',w.unit,'days',w.days,
      'assignee',w.assignee,'owner',w.owner_name,'remindedAt',w.reminded_at,'receivedAt',w.received_at,
      'recordedBy',w.recorded_by,'method',w.method,'employeeTelegram',case when mode<>'staff' then w.telegram_state end,
      'canRecord',mode in ('staff','manager') and not w.has_receipt)
      order by w.has_receipt,w.days desc nulls last,w.age desc nulls last,w.received_at desc nulls last,w.id) from work w),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'eligible',notices)
      order by full_name,id) from roster),'[]')
  ) into result;
  return result;
end $function$;


-- Older service tools remain usable for the HR Head. Other managers must use
-- their assignment-scoped access, including when the legacy RPC is called directly.
create function nte_watch.service_change(p_command uuid,p_action text,p_cases jsonb,p_assignee uuid,p_telegram boolean)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=public.current_hris_user_id();
begin
 if auth.uid() is null or (nte_watch.mode(who) is distinct from 'head' and
    not coalesce(nte_watch.mode(who)='staff' and p_action='employee_link'
      and jsonb_array_length(p_cases)=1 and nte_watch.task(who,(p_cases->0->>'id')::uuid),false))
 then raise exception 'Service action unavailable' using errcode='42501';end if;
 return private.manage_nte_service(p_command,p_action,p_cases,p_assignee,p_telegram);
end $$;
create or replace function public.manage_nte_service(p_command uuid,p_action text,p_cases jsonb,p_assignee uuid default null,p_telegram boolean default true)
returns jsonb language sql security invoker set search_path=''
return nte_watch.service_change(p_command,p_action,p_cases,p_assignee,p_telegram);
revoke execute on function private.manage_nte_service(uuid,text,jsonb,uuid,boolean) from public,anon,authenticated;

-- Keep the issued-document workflow available without disclosing all case events.
create or replace function public.get_nte_personal_service_tasks() returns jsonb language sql stable security invoker set search_path=''
 return (select coalesce(jsonb_agg(c.value),'[]') from jsonb_array_elements(private.nte_service_worklist()->'cases') c(value)
 where (c.value->>'canRecord')::boolean and c.value->>'receivedAt' is null);

-- Case-specific supporting material. Storage policy checks actor and current scope
-- on each download. Only a validated uploaded object can be linked by the writer.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('nte-private-updates','nte-private-updates',false,5242880,array['application/pdf','image/png','image/jpeg']);
create function nte_watch.file_allowed(path text,writing boolean) returns boolean language plpgsql stable security definer set search_path='' as $$
declare who uuid:=public.current_hris_user_id(); nid uuid; m text:=nte_watch.mode(who);
begin
 if auth.uid() is null or who is null or m is null then return false;end if;
 nid:=split_part(path,'/',1)::uuid;
 if not exists(select from nte_watch.board b where b.id=nid and nte_watch.visible(who,m,b)
   and (not writing or b.stage<>'closed' and b.hr=who)) then return false;end if;
 if writing then return split_part(path,'/',2)=auth.uid()::text and path ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}\.(jpg|png|pdf)$';end if;
 return exists(select from nte_watch.journal j where j.notice=nid and j.body->>'file'=path and (m in ('board','head') or j.actor=who));
exception when invalid_text_representation then return false;
end $$;
create policy nte_update_upload on storage.objects for insert to authenticated with check(bucket_id='nte-private-updates' and nte_watch.file_allowed(name,true));
create policy nte_update_download on storage.objects for select to authenticated using(bucket_id='nte-private-updates' and nte_watch.file_allowed(name,false));

-- Every follow-up is bound to the current version, pending action and assignee.
-- Inbox rows never pass through external email, push or Telegram forwarding.
create function nte_watch.post(nid uuid,s text,k text,by_id uuid,recipient uuid,payload jsonb,
 until_at timestamptz,group_id uuid,unique_token text default null) returns boolean language plpgsql set search_path='' as $$
begin
 insert into nte_watch.journal(notice,step,kind,actor,target,body,due,batch,token)
 values(nid,s,k,by_id,recipient,coalesce(payload,'{}'),until_at,group_id,unique_token) on conflict(token) do nothing;
 return found;
end $$;
create function nte_watch.deliver(group_id uuid,label text) returns void language sql set search_path='' as $$
 insert into nte_watch.mail(person,batch,title)
 select distinct target,group_id,label from nte_watch.journal where batch=group_id and target is not null
 on conflict(person,batch) do nothing
$$;
create function nte_watch.history(nid uuid,who uuid,m text,limited boolean,assigned_at timestamptz)
 returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind',kind,'stamp',stamp,'name',h.full_name,
  'target',r.full_name,'body',body,'due',due,'actor',person)) order by stamp,seq),'[]') from (
 select j.seq,j.kind,j.stamp,j.actor person,j.target,j.body,j.due from nte_watch.journal j where j.notice=nid
 and (m in ('board','head') or (j.kind not in ('private','assign','escalation','assistance','summary') and
    (j.actor=who or (j.target=who and j.stamp>=assigned_at) or not limited and j.kind like 'evidence_%')))
 union all
 select e.id,e.event,e.occurred_at,e.actor,null,
   case when e.event='Status changed' then jsonb_build_object('previous',e.details->>'from','current',e.details->>'to')
     when e.event='Personal service assigned' then jsonb_build_object('owner',e.details->>'assigneeName')
     when e.event='Service report recorded' then jsonb_build_object('outcome',e.details->>'outcome') end,null
 from private.nte_case_events e where e.nte_id=nid and (not limited or e.event='Service report recorded' and e.actor=who)
 and (e.event in ('Status changed','Employee explanation submitted','NTE created','Employee confirmed receipt','Receipt documented','Formal service required','Service report recorded','For Notice of Decision Drafting','HR marked NTE served','Notice of Decision draft created','Signed in person on HR device') or e.event like 'Notice of Decision: %'
  or m in ('board','head') and e.event in ('Personal service assigned','Personal service reminder requested','Employee dashboard notification delivered','Employee email accepted by provider'))
 union all
 select 0,'NTE approval · '||a.status,a.actioned_at,a.approver_user_id,null,null,null from public.nte_approvals a where a.nte_id=nid and a.actioned_at is not null and not limited
 union all
 select 0,'Investigation completed',a.created_at,a.actor,null,null,null from case_correspondence.audit a
 join public.ntes n on n.incident_report_id=a.case_id where n.id=nid and not limited and a.action='Ready for Endorsement'
 union all
 select 0,'Evidence requested',q.created_at,q.sender,q.recipient,null,q.deadline from case_correspondence.questions q
 join public.ntes n on n.incident_report_id=q.case_id where n.id=nid and not limited
 union all
 select 0,'Evidence submitted',q.replied_at,q.recipient,null,null,null from case_correspondence.questions q
 join public.ntes n on n.incident_report_id=q.case_id where n.id=nid and not limited and q.replied_at is not null
 ) x left join public.hris_users h on h.id=x.person left join public.hris_users r on r.id=x.target
$$;


create function nte_watch.remember_miss(b nte_watch.board) returns void language plpgsql set search_path='' as $$
begin
 if b.promised<now() and b.hr is not null and b.stage<>'closed' then
  perform nte_watch.post(b.id,b.step,'missed',null,b.hr,jsonb_build_object('original',b.promised),
   b.promised,null,'miss:'||b.id||':'||b.step||':'||b.hr||':'||extract(epoch from b.promised));
 end if;
end $$;
-- Do not require a daily job to run between missing a commitment and finishing the work.
create function nte_watch.before_transition() returns trigger language plpgsql security definer set search_path='' as $$
declare nid uuid:=coalesce(to_jsonb(old)->>'nte_id',to_jsonb(old)->>'id')::uuid; x nte_watch.board;
begin
 if exists(select from nte_watch.journal where notice=nid and kind='response' and due<now()) then
  select * into x from nte_watch.board where id=nid;
  if found then perform nte_watch.remember_miss(x);end if;
 end if;
 return new;
end $$;
create trigger watch_nte_deadline before update of status on public.ntes for each row when (old.status is distinct from new.status) execute function nte_watch.before_transition();
create trigger watch_decision_deadline before update of status on public.resolutions for each row when (old.status is distinct from new.status) execute function nte_watch.before_transition();
create trigger watch_service_deadline before update of assignee on private.nte_service_assignments for each row when (old.assignee is distinct from new.assignee) execute function nte_watch.before_transition();

create function nte_watch.batch_action(who uuid,m text,action text,p jsonb)
 returns jsonb language plpgsql set search_path='' as $$
declare x nte_watch.board; dest uuid; head_id uuid:=private.evaluation_hr_head(); batch_id uuid:=gen_random_uuid();
 due_at timestamptz; count_sent int:=0; recent int:=0; no_hr int:=0; total int; skipped int:=0; restricted boolean;
 seen uuid[]:='{}'; stages text[]:='{}'; units text[]:='{}'; note text:=trim(coalesce(p->>'note',''));
 ids uuid[]; delivery text; period integer;
begin
 if m not in ('head','board') or m is null or jsonb_typeof(p->'items') is distinct from 'array' then raise exception 'Management required';end if;
 select array_agg(distinct (v->>'id')::uuid) into ids from jsonb_array_elements(p->'items') v;
 total:=cardinality(ids);
 if coalesce(total,0) not between 1 and 1000 then raise exception 'Select 1 to 1,000 cases'; end if;
 if action not like 'preview%' then
   perform 1 from public.ntes n where n.id=any(ids) order by n.id for update;
   perform 1 from private.nte_service_assignments a where a.nte_id=any(ids) order by a.nte_id for update;
 end if;
 select remind into period from nte_watch.targets where stage='followup';
 due_at:=coalesce(nte_watch.eod(nullif(p->>'date','')::date),nte_watch.business_due(nte_watch.today(),period));
 if due_at<=now() and action in ('bump','preview') then raise exception 'Choose a future response deadline';end if;
 for x in select b.* from nte_watch.board b where b.id=any(ids) order by b.id loop
  if not coalesce(nte_watch.visible(who,m,x),false) then raise exception 'Case unavailable' using errcode='42501';end if;
  total:=total-1;
  if x.stage='closed' or (p->>'onlyLate'='true' and not x.overdue) then skipped:=skipped+1;continue;end if;
  if not exists(select from jsonb_array_elements(p->'items') i where i->>'id'=x.id::text
     and i->>'step'=x.step and (i->>'hr')::uuid is not distinct from x.hr and
     (i->>'revision')::int=x.revision) then raise exception 'Case changed. Refresh and preview again.';end if;
  if x.hr is null then no_hr:=no_hr+1;end if;
  if action='assign' then
    if coalesce(p->>'scope','') not in ('service','full') then raise exception 'Choose task or full case scope';end if;
    dest:=(p->>'person')::uuid;
    restricted:=coalesce(p->>'scope'='service',false);
    if not coalesce(private.nte_service_eligible(dest,x.id),false) or nte_watch.mode(dest) is null or
     (restricted and (x.stage<>'service' or x.status='Approved')) then raise exception 'Choose eligible HR staff for this task';end if;
    if dest=x.hr and ((x.full_id=dest and not restricted) or (restricted and x.full_id is null)) then skipped:=skipped+1;continue;end if;
    perform nte_watch.remember_miss(x);
    if restricted then delete from nte_watch.owners where notice=x.id;
    else
      insert into nte_watch.owners values(x.id,dest,clock_timestamp(),who)
       on conflict(notice) do update set person=excluded.person,since=excluded.since,changed_by=excluded.changed_by;
    end if;
    if x.stage='service' or x.service_id is not null then
     insert into private.nte_service_assignments as a(nte_id,version,assignee,assigned_at,assigned_by,revision)
      values(x.id,x.ver,dest,clock_timestamp(),who,1)
      on conflict(nte_id,version) do update set assignee=excluded.assignee,assigned_at=excluded.assigned_at,assigned_by=who,
        revision=a.revision+1,reminded_at=null,staff_command=null,employee_command=null;
    end if;
    perform nte_watch.post(x.id,x.step,'assign',who,dest,jsonb_build_object('previous',x.owner,'scope',case when restricted then 'Service only' else 'Full case' end),null,batch_id);
    delivery:='NTE assignment';
  elsif action in ('escalate','preview_escalate') then
    dest:=head_id;
    if x.escalated_at>now()-interval '24 hours' then recent:=recent+1;continue;end if;
    if dest is null or dest=x.subject or not coalesce(nte_watch.unit_ok(dest,nte_watch.mode(dest),x.bu),false) then raise exception 'No eligible HR Head for this unit';end if;
    if action='escalate' then
      perform nte_watch.post(x.id,x.step,'escalation',who,dest,jsonb_build_object('note',note),null,batch_id);
      delivery:='NTE escalation';
    end if;
  else
    dest:=coalesce(x.hr,head_id);
    if dest is null or dest=x.subject or (x.hr is null and not coalesce(nte_watch.unit_ok(dest,nte_watch.mode(dest),x.bu),false)) then raise exception 'No eligible HR Head for this unit';end if;
    if exists(select from nte_watch.journal j where j.notice=x.id and j.step=x.step and j.target=dest and
       j.kind in ('request','unassigned') and j.stamp>now()-interval '24 hours') then recent:=recent+1;continue;end if;
    if action='bump' then
      perform nte_watch.post(x.id,x.step,case when x.hr is null then 'unassigned' else 'request' end,who,dest,
       jsonb_build_object('note',note,'stage',x.stage,'next',case when x.hr is null then 'Assign an HR owner' else x.next_action end),due_at,batch_id);
      delivery:='Management follow-up required';
    end if;
  end if;
  count_sent:=count_sent+1;
  if not dest=any(seen) then seen:=array_append(seen,dest);end if;
  if not x.unit=any(units) then units:=array_append(units,x.unit);end if;
  if not x.stage=any(stages) then stages:=array_append(stages,x.stage);end if;
 end loop;
 if total<>0 then raise exception 'Case unavailable';end if;
 if delivery is not null then perform nte_watch.deliver(batch_id,delivery);end if;
 return jsonb_build_object('count',count_sent,'recent',recent,'unassigned',no_hr,'closed',skipped,'recipients',cardinality(seen),
  'units',units,'stages',stages,'due',due_at,'names',coalesce((select jsonb_agg(full_name order by full_name) from public.hris_users where id=any(seen)),'[]'));
end $$;

create function nte_watch.change_case(who uuid,m text,action text,p jsonb)
 returns jsonb language plpgsql set search_path='' as $$
declare nid uuid:=(p->>'id')::uuid; x nte_watch.board; group_id uuid:=gen_random_uuid(); recipient uuid;
 note text:=trim(coalesce(p->>'note','')); reason text:=trim(coalesce(p->>'reason',''));
 nxt text:=trim(coalesce(p->>'next','')); status text:=p->>'status'; file_path text:=nullif(p->>'file','');
 due_at timestamptz:=nte_watch.eod(nullif(p->>'date','')::date); payload jsonb; label text;
begin
 perform 1 from public.ntes where id=nid for update;
 select * into x from nte_watch.board where id=nid;
 if not found or not coalesce(nte_watch.visible(who,m,x),false) or x.stage='closed' or p->>'step' is distinct from x.step
 or (p->>'hr')::uuid is distinct from x.hr then raise exception 'Case unavailable or changed. Refresh.' using errcode='42501';end if;
 if action in ('response','block','ack','read') then
  if x.hr is distinct from who then raise exception 'Only the current assignee can update this follow-up';end if;
  if action in ('ack','read') then
   if x.unanswered then perform nte_watch.post(nid,x.step,action,who,who,'{}',null,null,
      action||':'||nid||':'||extract(epoch from x.requested_update));
    update nte_watch.mail a set opened=clock_timestamp() where a.person=who and opened is null and
      exists(select from nte_watch.journal j where j.batch=a.batch and j.notice=nid and j.target=who and j.kind='request' and j.stamp=x.requested_update)
      and not exists(select from nte_watch.journal j where j.batch=a.batch and j.target=who and j.notice<>nid);
   end if;
   return '{}'::jsonb;
  end if;
  if length(note)<10 or lower(regexp_replace(note,'[^[:alpha:]]','','g')) ~ '^(noted|ok|yes|acknowledged|received|thanks|thankyou)(po|thankyou|thanks)*$'
     or length(nxt)<5 then raise exception 'Describe progress and the next action. Acknowledgment alone is not a response.';end if;
  if file_path is not null and (not nte_watch.file_allowed(file_path,true) or not exists(select from storage.objects
      where bucket_id='nte-private-updates' and name=file_path)) then raise exception 'Upload the supporting document to this case first';end if;
  if status is null or status not in ('Completed','In Progress','Scheduled for Service','Employee Unavailable','Awaiting Employee Explanation',
   'Awaiting BU Manager','Awaiting Evidence','Awaiting Reviewer','Awaiting Approval','Requires HR Head Assistance','Blocked','Other')
   then raise exception 'Choose a response';end if;
  if status<>'Completed' and (due_at is null or due_at<now()) then raise exception 'Set a current or future commitment';end if;
  if status='Completed' then due_at:=null;end if;
  if (x.overdue or x.promised is not null and due_at is distinct from x.promised or status in ('Blocked','Requires HR Head Assistance','Other')) and length(reason)<5
   then raise exception 'Explain the delay or commitment revision';end if;
  if (action='block' or status in ('Blocked','Requires HR Head Assistance')) and
     (length(trim(coalesce(p->>'needed','')))<2 or length(trim(coalesce(p->>'category','')))<3
       or nullif(p->>'identified','') is null or (p->>'identified')::date>nte_watch.today()
       or nullif(p->>'review','') is null or (p->>'review')::date<nte_watch.today() or due_at is null)
    then raise exception 'Include the blocker, date identified, assistance needed and next review';end if;
  perform nte_watch.remember_miss(x);
  payload:=jsonb_strip_nulls(jsonb_build_object('note',note,'reason',reason,'next',nxt,'status',status,'file',file_path,'previous',x.promised,
    'hours',case when x.unanswered then round((extract(epoch from (clock_timestamp()-x.requested_update))/3600)::numeric,2) end));
  perform nte_watch.post(nid,x.step,'response',who,who,payload,due_at,null);
  if action='block' or status in ('Blocked','Requires HR Head Assistance') then
    recipient:=private.evaluation_hr_head();
    if recipient is null or recipient=x.subject or not coalesce(nte_watch.unit_ok(recipient,nte_watch.mode(recipient),x.bu),false) then raise exception 'No eligible HR Head';end if;
    perform nte_watch.post(nid,x.step,'block',who,recipient,payload||jsonb_build_object('category',p->>'category','needed',p->>'needed',
       'identified',(p->>'identified')::date,'review',(p->>'review')::date),nte_watch.eod((p->>'review')::date),group_id);
    label:='NTE assistance requested';
  end if;
  if x.unanswered then
   select actor into recipient from nte_watch.journal where notice=nid and kind='request' and step=x.step and target=who order by seq desc limit 1;
   if recipient is not null and nte_watch.unit_ok(recipient,nte_watch.mode(recipient),x.bu) then
    perform nte_watch.post(nid,x.step,'answered',who,recipient,'{}',null,group_id);
    label:=coalesce(label,'NTE update received');
   end if;
  end if;
 elsif action in ('resolve','instructions','private','assistance') and m in ('head','board') then
  if length(note)<5 then raise exception 'Add the instructions or resolution';end if;
  if action='resolve' and x.blocker is null then raise exception 'No active blocker';end if;
  recipient:=case when action='private' then null when action='assistance' then private.evaluation_hr_head() else x.hr end;
  if action<>'private' and (recipient is null or recipient=x.subject) then raise exception 'Assign a responsible HR staff member first';end if;
  perform nte_watch.post(nid,x.step,action,who,recipient,jsonb_build_object('note',note),null,group_id);
  label:='NTE follow-up instructions';
 else raise exception 'Not authorized' using errcode='42501';end if;
 if label is not null then perform nte_watch.deliver(group_id,label);end if;
 return '{}'::jsonb;
end $$;


-- Scoped notification projection. No case fields are copied to general-purpose
-- notifications. Stale, out-of-scope or reassigned items disappear on read.
create function nte_watch.mail_access(who uuid,m text,b nte_watch.board,j nte_watch.journal)
 returns boolean language sql stable set search_path='' as $$
 select j.target=who and b.subject is distinct from who
 and ((nte_watch.visible(who,m,b) and (m in ('head','board') or b.hr=who and j.stamp>=b.assigned_at))
  or (j.kind='automatic' and ((b.stage='approval' and b.reviewer=who) or (b.stage='review' and who=any(b.approvers)))
    and private.can_view_nte(b.id)))
 and (j.kind='summary' or (b.step=j.step and b.stage<>'closed'
  and (j.kind<>'request' or (b.hr=who and b.requested_update=j.stamp))
  and (j.kind<>'unassigned' or b.hr is null)))
$$;
create function nte_watch.inbox(who uuid,m text,action text,p jsonb) returns jsonb language plpgsql set search_path='' as $$
declare result jsonb;
begin
 if not exists(select from nte_watch.mail where person=who) then return '[]';end if;
 if action in ('open','openAll') then
  with opened as (
   update nte_watch.mail set opened=clock_timestamp() where person=who and opened is null
    and (action='openAll' or id=(p->>'id')::uuid) returning batch,opened
  ) insert into nte_watch.journal(notice,step,actor,target,kind,stamp,token)
    select j.notice,j.step,who,who,case when j.kind='request' then 'read' else 'opened' end,a.opened,
     'open:'||j.seq from opened a join nte_watch.journal j on j.batch=a.batch and j.target=who
     join nte_watch.board b on b.id=j.notice where nte_watch.mail_access(who,m,b,j)
     on conflict(token) do nothing;
  return '[]';
 end if;
 with msgs as materialized (select * from nte_watch.mail where person=who order by sent desc limit 60),
 items as (
  select j.batch,b.id,b.stage,j.kind,b.unit,b.ref,b.days,b.next_action,j.due,j.body->>'note' note,u.full_name sender,not coalesce(nte_watch.visible(who,m,b),false) reviewer_only
  from nte_watch.journal j join msgs a on j.batch=a.batch join nte_watch.board b on b.id=j.notice
  left join public.hris_users u on u.id=j.actor where j.target=who and nte_watch.mail_access(who,m,b,j)
 ), breakdown as (
   select batch,stage,count(*) n from items group by batch,stage
 ), groups as (
  select batch,count(*) cnt,min(id::text) nid,
   bool_or(reviewer_only) outside,
   (select string_agg(d.n||' '||d.stage,', ' order by d.stage) from breakdown d where d.batch=items.batch) stages,
   min(concat(ref,' · ',unit,' · ',stage,' · ',coalesce(days||'d','Date unavailable'),'. ',
    case when kind='unassigned' then 'Assign an HR owner' else next_action end,'. ',
    case when sender is not null then 'From '||sender||'. ' end,note,
    case when due is not null then ' Due '||to_char(due at time zone 'Asia/Manila','DD Mon YYYY') end)) msg
   from items group by batch
 )
 select coalesce(jsonb_agg(jsonb_build_object('id','nte-watch:'||a.id,'user_id',who,'title',a.title,
    'message',case when a.summary is not null then a.summary when g.cnt=1 then g.msg else g.cnt||' cases · '||g.stages||'. Review your pending cases.' end,
    'type','GENERAL','is_read',a.opened is not null,'created_at',a.sent,
    'link',case when g.outside then '/feedback/nte'||case when g.cnt=1 then '/'||g.nid else '' end
    else '/dashboard?nteBatch='||a.batch||case when g.cnt=1 and a.summary is null then '&nteCase='||g.nid else '' end||'#nte-personal-service' end) order by a.sent desc),'[]')
 into result from msgs a join groups g on g.batch=a.batch
 where a.summary is null or (g.cnt=(select count(*) from nte_watch.journal j where j.batch=a.batch and j.target=who)
  and ((m in ('head','board') and a.title like 'Management%') or (m='staff' and a.title like 'My NTE%')));
 return result;
end $$;

create function nte_watch.api(action text,p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=public.current_hris_user_id(); m text:=nte_watch.mode(who); result jsonb; x nte_watch.board;
 management boolean:=m in ('board','head'); allowed uuid[]; prev jsonb; targets jsonb;
begin
 -- A named approver may receive their own action without gaining monitor access.
 if m is null and auth.uid() is not null and action in ('mail','open','openAll') and exists(
  select from public.hris_users u join auth.users a on a.id=u.auth_user_id where u.id=who and u.status='Active'
   and a.deleted_at is null and not coalesce(u.is_duplicate,false) and (a.banned_until is null or a.banned_until<=now()))
 then return nte_watch.inbox(who,'reviewer',action,p);end if;
 if auth.uid() is null or who is null or m is null then
  if action='list' then return '{"mode":"none"}';end if;
  if action in ('mail','open','openAll') then return '[]';end if;
  raise exception 'Sign in with an authorized account' using errcode='42501';
 end if;
 if length(p::text)>250000 or length(p->>'note')>3000 or length(p->>'reason')>2000 or length(p->>'next')>1500 then raise exception 'Please shorten this request';end if;
 if action in ('mail','open','openAll') then return nte_watch.inbox(who,m,action,p);end if;
 if action in ('preview','bump','preview_escalate','escalate','assign') then return nte_watch.batch_action(who,m,action,p);end if;
 if action='settings' and management then
  select jsonb_agg(t) into prev from nte_watch.targets t;
  update nte_watch.targets t set remind=v.remind,escalate=v.escalate from
   jsonb_to_recordset(p->'targets') v(stage text,remind int,escalate int) where t.stage=v.stage;
  perform nte_watch.post(null,null,'settings',who,null,jsonb_build_object('previous',prev,'current',p->'targets'),null,null);
  return '{}';
 end if;
 if action='history' then
  select * into x from nte_watch.board where id=(p->>'id')::uuid;
  if not found or not coalesce(nte_watch.visible(who,m,x),false) then raise exception 'Case unavailable' using errcode='42501';end if;
  return nte_watch.history(x.id,who,m,not management and x.full_id is distinct from who,x.assigned_at);
 end if;
 if action='list' then
  if not management and not exists(select from nte_watch.owners where person=who)
    and not exists(select from private.nte_service_assignments where assignee=who)
    then return '{"mode":"none"}';end if;
  select coalesce(jsonb_agg(nte_watch.snapshot(b,who,m)||
     jsonb_build_object('inBatch',exists(select from nte_watch.journal j where j.notice=b.id and j.target=who and j.batch=(p->>'batch')::uuid
      and (management or j.stamp>=b.assigned_at))) order by b.overdue desc,b.days desc nulls last,b.ref),'[]'),
   array_agg(b.id) filter(where b.stage<>'closed')
  into result,allowed from nte_watch.board b where nte_watch.visible(who,m,b);
  if not management and jsonb_array_length(result)=0 then return '{"mode":"none"}';end if;
  return jsonb_build_object('mode',m,'who',who,'today',nte_watch.today(),'cases',result,
   'targets',case when management then (select jsonb_agg(t order by stage) from nte_watch.targets t) end,
   'units',case when management then (select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name)
     from public.business_units b where nte_watch.unit_ok(who,m,b.id)) end,
   'staff',case when management then (
    select jsonb_agg(s order by s.name) from (select u.id,u.full_name name,jsonb_agg(e.notice_id) eligible
    from private.nte_service_eligible_pairs(array(select distinct user_id from public.user_roles where is_active and role_id in ('HR Manager','HR Staff')),allowed) e
    join public.hris_users u on u.id=e.staff_id group by u.id,u.full_name) s) end);
 end if;
 return nte_watch.change_case(who,m,action,p);
end $$;
create function public.nte_monitor(p_action text default 'list',p_data jsonb default '{}') returns jsonb language sql security invoker set search_path='' as $$
 select nte_watch.api(p_action,p_data)
$$;
revoke all on function public.nte_monitor(text,jsonb) from public,anon,authenticated;
grant execute on function public.nte_monitor(text,jsonb) to authenticated;


-- Evaluate only the current owner and stage. Dedupe both the scheduled slot
-- and the exact action that prompted it. No mutation of disciplinary records.
create function nte_watch.tick() returns void language plpgsql security definer set search_path='' as $$
declare local_time timestamp:=now() at time zone 'Asia/Manila'; today date:=local_time::date;
 period int:=extract(hour from local_time); h uuid:=private.evaluation_hr_head(); group_id uuid:=gen_random_uuid();
 bundle uuid; r record; b nte_watch.board; m text; suffix text; deadline timestamptz; add_days int;
 report text; code text; dest uuid; entries int; escalate boolean; targets uuid[];
begin
 if not pg_try_advisory_xact_lock(hashtext('nte-watch-clock')) then return;end if;
 insert into nte_watch.jobs(slot) values(today||':'||period) on conflict do nothing;
 if not found then return;end if;
 select t.escalate-t.remind into add_days from nte_watch.targets t where stage='followup';
 for b in select * from nte_watch.board where stage<>'closed' loop
  perform nte_watch.remember_miss(b);
  suffix:=b.id||':'||b.step||':'||coalesce(b.hr::text,'none');
  if b.hr is null and b.subject is distinct from h and nte_watch.unit_ok(h,nte_watch.mode(h),b.bu) then
   perform nte_watch.post(b.id,b.step,'unassigned',null,h,'{}',null,group_id,'owner:'||suffix);
  end if;
  -- Existing receipt, employee response and correspondence workers retain those routes.
  if nte_watch.day(b.deadline)<=today then
   targets:=case b.party when 'Assigned HR' then array[b.hr] when 'NTE approver' then array[b.reviewer]
     when 'Decision approver' then b.approvers else array[]::uuid[] end;
   foreach dest in array coalesce(targets,'{}') loop
    if dest is null or dest=b.subject or b.blocker is not null or b.requested_update>now()-interval '24 hours' then continue;end if;
    if exists(select from public.hris_users where id=dest and status='Active') then
     perform nte_watch.post(b.id,b.step,'automatic',null,dest,jsonb_build_object('party',b.party),b.deadline,group_id,'target:'||suffix||':'||dest);
    end if;
   end loop;
  end if;
  deadline:=least(case when b.unanswered then b.response_due end,b.promised,nte_watch.eod((b.blocker->>'review')::date));
  escalate:=coalesce(deadline<now(),false) or coalesce(b.threshold<now(),false)
    or (b.stage<>'explanation' and nte_watch.day(b.threshold)=today);
  if escalate and b.subject is distinct from h and nte_watch.unit_ok(h,nte_watch.mode(h),b.bu) then
   code:=case when b.unanswered and b.response_due<now() then 'Unanswered follow-up' when b.promised<now() then 'Missed commitment'
     when b.blocker is not null then 'Blocker review' else 'Stage target' end;
   perform nte_watch.post(b.id,b.step,'escalation',null,h,jsonb_build_object('note',code),deadline,group_id,
    'head:'||suffix||':'||code||':'||coalesce(extract(epoch from b.requested_update)::text,''));
   if b.unanswered and now()>nte_watch.business_due(nte_watch.day(b.response_due),add_days) then
    for dest in select distinct ur.user_id from public.user_roles ur where ur.role_id='Board of Director' and ur.is_active and ur.user_id is distinct from b.subject
      and nte_watch.unit_ok(ur.user_id,nte_watch.mode(ur.user_id),b.bu) loop
     perform nte_watch.post(b.id,b.step,'escalation',null,dest,jsonb_build_object('note','Unanswered follow-up · BOD'),b.response_due,group_id,
      'board:'||suffix||':'||dest||':'||extract(epoch from b.requested_update));
    end loop;
   end if;
  end if;
 end loop;
 perform nte_watch.deliver(group_id,'NTE actions and escalations');
 if period not in (8,18) then return;end if;
 -- Only scoped totals. Detailed unit, responsibility and aging breakdowns are
 -- computed again when opening the digest so revoked assignments cannot leak.
 for r in select distinct user_id from public.user_roles where is_active and role_id in ('Board of Director','HR Manager','HR Staff') loop
  m:=nte_watch.mode(r.user_id);
  if m is null then continue;end if;
  if m='staff' and not exists(select from nte_watch.owners where person=r.user_id)
    and not exists(select from private.nte_service_assignments where assignee=r.user_id) then continue;end if;
  bundle:=gen_random_uuid();
  with rows as materialized (
   select w.*,least(case when m<>'staff' or (w.party='Assigned HR' and w.blocker is null) then w.deadline end,
      case when w.unanswered then w.response_due end,w.promised,nte_watch.eod((w.blocker->>'review')::date)) check_due
    from nte_watch.board w where nte_watch.visible(r.user_id,m,w) and
    (w.stage<>'closed' or nte_watch.day(w.closed)=today)
  ), logged as (
   insert into nte_watch.journal(notice,kind,step,target,batch) select id,'summary',step,r.user_id,bundle from rows
  ), late_units as (
   select unit,count(*) n from rows where stage<>'closed' and check_due<now() group by unit
  ), late_owners as (
   select coalesce(responsible,waiting_for) who,count(*) n from rows where stage<>'closed' and check_due<now() group by 1
  ), counts as (
   select count(*) n,count(*) filter(where stage<>'closed') active,
    count(*) filter(where nte_watch.day(created)=today) opened,
    count(*) filter(where stage='closed') completed,
    count(*) filter(where nte_watch.day(check_due)=today) due,
    count(*) filter(where nte_watch.day(check_due)=today+1) tomorrow,
    count(*) filter(where check_due<now() and stage<>'closed') late,
    count(*) filter(where overdue and nte_watch.day(check_due)=today-1) new_late,
    count(*) filter(where unanswered) pending,count(*) filter(where missed) broken,
    count(*) filter(where promised>=now()) promised_count,
    count(*) filter(where blocker is not null) blocked,count(*) filter(where escalated_at is not null) raised,
    count(*) filter(where stage='service') service,count(*) filter(where stage='evidence') evidence,
    count(*) filter(where nte_watch.day(last_activity)<today and stage<>'closed') stalled,
    max(days) filter(where stage<>'closed') oldest,
    (select count(distinct l.notice) from nte_watch.journal l join rows w on w.id=l.notice
       where l.kind='response' and l.body->>'status'='Completed' and l.actor=r.user_id and nte_watch.day(l.stamp)=today) finished from rows
  )
  select n,concat(active,' open · ',late,' overdue · ',pending,' unanswered · ',broken,' missed commitments · ',blocked,' blockers. ',
    case when period=8 then concat(due,' due today · ',service,' service · ',evidence,' evidence · ',promised_count,' commitments · oldest ',coalesce(oldest||'d','unknown'),
      case when m<>'staff' and late>0 then concat('. By unit: ',(select string_agg(unit||' '||n,', ' order by n desc) from late_units),
      '. Waiting on: ',(select string_agg(who||' '||n,', ' order by n desc) from late_owners)) end)
     else concat(case when m='staff' then finished||' actions completed · ' end,completed,' closed · ',opened,' new · ',new_late,' newly overdue · ',raised,' escalated · ',stalled,' without progress · ',tomorrow,' due tomorrow') end)
  into entries,report from counts;
  if entries>0 then
   insert into nte_watch.mail(person,batch,title,summary) values(r.user_id,bundle,
    case when m='staff' then 'My NTE cases' else 'Management · NTE' end||
    case when period=8 then ' · Morning actions' else ' · End of day' end,report);
  end if;
 end loop;
end $$;
revoke all on all tables in schema nte_watch from public,anon,authenticated;
revoke all on all sequences in schema nte_watch from public,anon,authenticated;
revoke execute on all functions in schema nte_watch from public,anon,authenticated;
grant execute on function nte_watch.service_change(uuid,text,jsonb,uuid,boolean),nte_watch.api(text,jsonb),nte_watch.guard(uuid),nte_watch.file_allowed(text,boolean) to authenticated;
-- UTC 00:00 and 10:00 are 08:00 and 18:00 Philippine time.
select cron.schedule('nte-private-accountability','0 0,10 * * *','select nte_watch.tick()');
notify pgrst,'reload schema';
