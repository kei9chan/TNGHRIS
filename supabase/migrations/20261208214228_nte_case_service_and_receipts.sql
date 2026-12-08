-- Keep service attempts, receipt, and HR's completion decision independent.
create table private.nte_formal_service (
 nte_id uuid primary key references public.ntes(id), version integer not null,
 required_at timestamptz not null default now(), required_by uuid not null references public.hris_users(id),
 completed_at timestamptz, completed_by uuid references public.hris_users(id), completed_attempt uuid
);
create table private.nte_service_attempts (
 id uuid primary key, nte_id uuid not null references public.ntes(id), version integer not null,
 employee_id uuid not null references public.hris_users(id), outcome text not null check(outcome in
 ('documented','signed','refused_signature','refused_copy','unavailable','courier','courier_received','external_ack','external_reply','correction')),
 actual_at timestamptz not null, entered_at timestamptz not null default clock_timestamp(),
 entered_by uuid not null references public.hris_users(id), server_name text not null,
 location text not null, notes text, witnesses text, carrier text, tracking text,
 attachment text, prior_attempt uuid references private.nte_service_attempts(id),
 signature text, wording text, source text not null
);
create index nte_service_attempts_case on private.nte_service_attempts(nte_id,version,entered_at);
alter table private.nte_formal_service add foreign key(completed_attempt) references private.nte_service_attempts(id);
create trigger immutable_service_attempt before update or delete on private.nte_service_attempts
 for each row execute function private.nte_immutable();
create table private.nte_document_archive (
 nte_id uuid references public.ntes(id), version integer not null, pdf text not null,
 sha256 text not null, primary key(nte_id,version)
);
create table private.nte_signing_sessions (
 token uuid primary key default gen_random_uuid(), nte_id uuid not null references public.ntes(id),
 version integer not null, employee_id uuid not null references public.hris_users(id),
 witness uuid not null references public.hris_users(id), location text not null,
 expires_at timestamptz not null default now()+interval '15 minutes', completed_at timestamptz
);
create index nte_signing_witness on private.nte_signing_sessions(witness) where completed_at is null;
alter table private.nte_formal_service enable row level security;
alter table private.nte_service_attempts enable row level security;
alter table private.nte_document_archive enable row level security;
alter table private.nte_signing_sessions enable row level security;
revoke all on private.nte_formal_service,private.nte_service_attempts,private.nte_document_archive,private.nte_signing_sessions from public,anon,authenticated;

create function private.nte_reference(n public.ntes) returns text language sql immutable set search_path='' as $$
 select coalesce(nullif(trim(n.nte_code),''),nullif(trim(n.nte_number),''),n.id::text)
$$;
create function private.nte_receipt_wording(n public.ntes) returns text language sql immutable set search_path='' as $$
 select 'I confirm that I received a copy of NTE '||private.nte_reference(n)||'. My acknowledgment confirms receipt only. I may submit my explanation separately.'
$$;

-- Reuse the locked, issued notice and freeze the first PDF rendered for it.
create function public.get_nte_document_archive(p_nte_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare n public.ntes; pdf text;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) or not private.nte_is_published(p_nte_id) then raise exception 'Issued NTE unavailable' using errcode='42501'; end if;
 select * into strict n from public.ntes where id=p_nte_id;
 select a.pdf into pdf from private.nte_document_archive a where a.nte_id=n.id and a.version=coalesce(n.approval_version,1);
 return jsonb_build_object('number',private.nte_reference(n),'version',coalesce(n.approval_version,1),'pdf',pdf,'html',case when pdf is null then n.body end);
end $$;
create function public.archive_nte_pdf(p_nte_id uuid,p_version int,p_pdf text) returns void language plpgsql security definer set search_path='' as $$
declare bytes bytea;
begin
 if p_pdf is null or length(p_pdf)>11500000 or left(p_pdf,7)<>'JVBERi0' then raise exception 'Invalid PDF';end if;
 if not exists(select from public.ntes n where n.id=p_nte_id and coalesce(n.approval_version,1)=p_version and private.nte_is_published(n.id)) then raise exception 'Document version changed';end if;
 bytes:=decode(p_pdf,'base64');
 insert into private.nte_document_archive values(p_nte_id,p_version,p_pdf,encode(sha256(bytes),'hex')) on conflict do nothing;
end $$;
-- Preserve exact historical PDFs that already exist without touching the delivery queue.
insert into private.nte_document_archive
select nte_id,coalesce((snapshot->>'approvalVersion')::int,1),payload->'attachments'->0->>'content',pdf_hash
from private.nte_service_emails where pdf_hash is not null and payload->'attachments'->0->>'content' is not null
on conflict do nothing;

create function private.nte_require_service(n public.ntes,actor uuid) returns void language plpgsql set search_path='' as $$
begin
 insert into private.nte_formal_service(nte_id,version,required_by) values(n.id,coalesce(n.approval_version,1),actor) on conflict do nothing;
 if found then
  perform private.nte_event(n.id,'Formal service required',jsonb_build_object('version',coalesce(n.approval_version,1)));
  if private.nte_service_mode(actor)='staff' and private.nte_service_eligible(actor,n.id) then
   insert into private.nte_service_assignments as a(nte_id,version,assignee,assigned_by,assigned_at,revision)
   values(n.id,coalesce(n.approval_version,1),actor,actor,now(),1)
   on conflict(nte_id,version) do update set assignee=excluded.assignee,assigned_by=actor,assigned_at=now(),revision=a.revision+1 where a.assignee is null;
   if found then perform private.nte_event(n.id,'Personal service assigned',jsonb_build_object('assignee',actor,'assigneeName',(select full_name from public.hris_users where id=actor),'assignedBy',(select full_name from public.hris_users where id=actor)));end if;
  end if;
 end if;
end $$;
create function private.nte_staff_case(p_id uuid) returns public.ntes language plpgsql security definer set search_path='' as $$
declare n public.ntes;
begin
 select * into n from public.ntes where id=p_id for update;
 if auth.uid() is null or n.id is null or not private.nte_is_published(p_id) or n.status::text='Closed'
 or not coalesce(private.nte_service_can_record(p_id),false) then raise exception 'Only authorized HR staff may record service for this notice' using errcode='42501';end if;
 return n;
end $$;

create function public.require_nte_formal_service(p_nte_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare n public.ntes;
begin n:=private.nte_staff_case(p_nte_id); perform private.nte_require_service(n,public.current_hris_user_id());end $$;

-- Proof attachments are private, append-only and scoped to one case and uploader.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('nte-service-proof','nte-service-proof',false,5242880,array['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document','message/rfc822'])
 on conflict do nothing;
create function private.nte_proof_access(p text,writing boolean) returns boolean language plpgsql stable security definer set search_path='' as $$
declare nid uuid; actor uuid:=public.current_hris_user_id();
begin
 if auth.uid() is null or split_part(p,'/',1) !~ '^[a-fA-F0-9-]{36}$' then return false;end if;
 nid:=split_part(p,'/',1)::uuid;
 if not private.can_view_nte(nid) or not private.nte_is_published(nid) then return false;end if;
 if writing then return private.nte_service_can_record(nid) and split_part(p,'/',2)=auth.uid()::text; end if;
 return exists(select from public.ntes n join private.nte_service_attempts a on a.nte_id=n.id where n.id=nid and a.attachment=p and n.recipient_employee_id<>actor);
exception when invalid_text_representation then return false;
end $$;
create policy nte_service_proof_upload on storage.objects for insert to authenticated with check(bucket_id='nte-service-proof' and private.nte_proof_access(name,true));
create policy nte_service_proof_read on storage.objects for select to authenticated using(bucket_id='nte-service-proof' and private.nte_proof_access(name,false));

alter table private.nte_receipts drop constraint nte_receipts_method_check,
 add constraint nte_receipts_method_check check(method in ('Employee acknowledgment','Documented service','Employee explanation','External acknowledgment','Signed in person'));
create function private.establish_nte_receipt(n public.ntes,t timestamptz,actor uuid,method text,proof text) returns void
language plpgsql set search_path='' as $$
declare deadline timestamptz:=(((t at time zone 'Asia/Manila')::date+6)::timestamp at time zone 'Asia/Manila');
begin
 insert into private.nte_receipts(nte_id,received_at,recorded_by,method,proof,deadline_exclusive)
 values(n.id,t,actor,method,proof,deadline) on conflict(nte_id) do nothing;
 if not found then return;end if;
 perform set_config('app.nte_response_rpc','on',true);
 update public.ntes set response_deadline=deadline-interval '1 millisecond',receipt_recorded_at=now(),
 response_stage='Awaiting Employee Explanation' where id=n.id;
 perform private.nte_event(n.id,'Receipt documented',jsonb_build_object('receivedAt',t,'method',method,'proof',proof,'deadlineExclusive',deadline));
 perform private.nte_notify(n.id,'NTE received — written explanation requested','Please submit your explanation by '||
 to_char((deadline-interval '1 second') at time zone 'Asia/Manila','DD Mon YYYY HH24:MI')||' Philippine time.',n.id||':receipt');
end $$;

create function public.record_nte_attempt(p_nte_id uuid,p_command uuid,p_outcome text,p_actual_at timestamptz,p_details jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare n public.ntes; actor uuid:=public.current_hris_user_id(); entry private.nte_service_attempts;
 file_path text:=nullif(p_details->>'attachment',''); related uuid:=nullif(p_details->>'prior','')::uuid; issued timestamptz;
begin
 n:=private.nte_staff_case(p_nte_id);
 select * into entry from private.nte_service_attempts where id=p_command;
 if found then
  if entry.nte_id<>n.id or entry.entered_by<>actor or entry.outcome<>p_outcome then raise exception 'Attempt reference already used';end if;
  return entry.id;
 end if;
 select max((h->>'timestamp')::timestamptz) into issued from jsonb_array_elements(n.workflow_history) h where h->>'newStatus'='Issued';
 if p_actual_at is null or p_actual_at>clock_timestamp() or p_actual_at<coalesce(issued,n.created_at) then raise exception 'Enter the actual time between issuance and now';end if;
 if p_command is null or p_outcome is null or p_outcome not in ('signed','refused_signature','refused_copy','unavailable','courier','courier_received','external_ack','external_reply','correction')
 or nullif(trim(p_details->>'server'),'') is null or nullif(trim(p_details->>'location'),'') is null or length(p_details::text)>24000 then raise exception 'Enter the server, place and outcome';end if;
 if p_outcome in ('refused_signature','refused_copy','unavailable','external_ack','external_reply','correction','signed','courier_received') and nullif(trim(p_details->>'notes'),'') is null then raise exception 'Describe the outcome and evidence';end if;
 if p_outcome='courier' and (nullif(trim(p_details->>'carrier'),'') is null or nullif(trim(p_details->>'tracking'),'') is null or file_path is null) then raise exception 'Enter the carrier and tracking number and attach dispatch proof';end if;
 if file_path is not null and (split_part(file_path,'/',1)<>n.id::text or split_part(file_path,'/',2)<>auth.uid()::text or not exists(select from storage.objects where bucket_id='nte-service-proof' and name=file_path)) then raise exception 'Upload the proof to this case';end if;
 if p_outcome='courier_received' and (file_path is null or related is null or not exists(select from private.nte_service_attempts a where a.id=related and a.nte_id=n.id and a.outcome='courier' and a.actual_at<=p_actual_at)) then raise exception 'Select the dispatch and upload proof of delivery';end if;
 if p_outcome in ('external_ack','external_reply') and (p_details->>'method' is null or p_details->>'method' not in ('Employee email reply','Employee written explanation','Other explicit acknowledgment') or file_path is null or p_details->>'humanVerified' is distinct from 'true') then raise exception 'Attach and verify the employee’s own reply or acknowledgment';end if;
 if p_outcome='correction' and not exists(select from private.nte_service_attempts a where a.id=related and a.nte_id=n.id) then raise exception 'Select the original entry for correction';end if;
 if p_outcome not in ('correction','external_ack','external_reply') then
  if exists(select from private.nte_formal_service where nte_id=n.id and completed_at is not null) then raise exception 'Service is already complete. Add a dated correction instead';end if;
  perform private.nte_require_service(n,actor);
 end if;
 insert into private.nte_service_attempts(id,nte_id,version,employee_id,outcome,actual_at,entered_by,server_name,location,notes,witnesses,carrier,tracking,attachment,prior_attempt,source)
 values(p_command,n.id,coalesce(n.approval_version,1),n.recipient_employee_id,p_outcome,p_actual_at,actor,trim(p_details->>'server'),
 trim(p_details->>'location'),p_details->>'notes',p_details->>'witnesses',p_details->>'carrier',p_details->>'tracking',file_path,related,coalesce(nullif(p_details->>'method',''),'HR service report'));
 perform private.nte_event(n.id,case when p_outcome='external_ack' then 'Employee acknowledgment recorded by HR' when p_outcome='external_reply' then 'Employee reply recorded by HR' else 'Service report recorded' end,
 jsonb_build_object('attemptId',p_command,'outcome',p_outcome,'actualAt',p_actual_at));
 if p_outcome='external_ack' then
  perform private.establish_nte_receipt(n,p_actual_at,actor,'External acknowledgment','Employee acknowledgment verified by HR');
 elsif p_outcome='external_reply' and p_details->>'method'='Employee written explanation' then
  perform private.establish_nte_receipt(n,p_actual_at,actor,'Employee explanation','Employee written explanation verified by HR');
 end if;
 return p_command;
end $$;

create function public.start_nte_signing(p_nte_id uuid,p_location text) returns uuid language plpgsql security definer set search_path='' as $$
declare n public.ntes; token_id uuid; actor uuid:=public.current_hris_user_id();
begin
 n:=private.nte_staff_case(p_nte_id);
 if nullif(trim(p_location),'') is null or length(p_location)>1000 then raise exception 'Enter the location';end if;
 if exists(select from private.nte_formal_service where nte_id=n.id and completed_at is not null) then raise exception 'Service is complete';end if;
 if not exists(select from private.nte_document_archive where nte_id=n.id and version=coalesce(n.approval_version,1)) then raise exception 'Prepare the issued PDF first';end if;
 perform private.nte_require_service(n,actor);
 update private.nte_signing_sessions set expires_at=now() where witness=actor and completed_at is null and expires_at>now();
 insert into private.nte_signing_sessions(nte_id,version,employee_id,witness,location) values(n.id,coalesce(n.approval_version,1),n.recipient_employee_id,actor,trim(p_location)) returning token into token_id;
 return token_id;
end $$;

-- The handed-over device uses only this expiring, single-notice capability. It has no HR session.
create function public.present_nte_for_signing(p_token uuid,p_signature text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s private.nte_signing_sessions; n public.ntes; a private.nte_document_archive; signed_time timestamptz; attempt_id uuid; witness_name text;
begin
 select * into s from private.nte_signing_sessions where token=p_token and expires_at>clock_timestamp() for update;
 if not found then raise exception 'Signing session expired. Return the device to HR.';end if;
 if s.completed_at is not null then return jsonb_build_object('signed',true);end if;
 select * into strict n from public.ntes where id=s.nte_id for update;
 if n.recipient_employee_id<>s.employee_id or coalesce(n.approval_version,1)<>s.version or n.status::text='Closed'
 or not private.nte_service_eligible(s.witness,n.id) or not private.nte_is_published(n.id)
 or exists(select from private.nte_formal_service f where f.nte_id=n.id and f.completed_at is not null)
 or (private.nte_service_mode(s.witness)='staff' and exists(select from private.nte_service_assignments x where x.nte_id=n.id and x.version=s.version and x.assignee is distinct from s.witness))
 then raise exception 'Session no longer available';end if;
 select * into strict a from private.nte_document_archive where nte_id=n.id and version=s.version;
 if p_signature is null then return jsonb_build_object('name',n.recipient_name_snapshot,'number',private.nte_reference(n),'wording',private.nte_receipt_wording(n),'pdf',a.pdf,'expires',s.expires_at);end if;
 if length(p_signature)>650000 or p_signature !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$' then raise exception 'A drawn signature is required';end if;
 signed_time:=clock_timestamp();
 select full_name into strict witness_name from public.hris_users where id=s.witness;
 insert into private.nte_service_attempts(id,nte_id,version,employee_id,outcome,actual_at,entered_by,server_name,location,witnesses,signature,wording,source)
 values(gen_random_uuid(),n.id,s.version,s.employee_id,'signed',signed_time,s.witness,witness_name,s.location,witness_name,p_signature,private.nte_receipt_wording(n),'Signed in person on HR device')
 returning id into attempt_id;
 update private.nte_signing_sessions set completed_at=signed_time where token=p_token;
 perform private.establish_nte_receipt(n,signed_time,s.witness,'Signed in person','Employee signed receipt on HR device');
 perform private.nte_event(n.id,'Signed in person on HR device',jsonb_build_object('actualAt',signed_time,'employee',s.employee_id,'version',s.version,'witness',s.witness,'attemptId',attempt_id));
 return jsonb_build_object('signed',true);
end $$;

create function public.get_nte_signed_receipt(p_nte_id uuid,p_attempt uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare receipt jsonb;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select jsonb_build_object('name',n.recipient_name_snapshot,'employeeId',a.employee_id,'number',private.nte_reference(n),'version',a.version,
 'wording',a.wording,'signature',a.signature,'signedAt',a.actual_at,'witness',a.server_name,'location',a.location,'method',a.source,'sha256',pdf.sha256)
 into strict receipt from private.nte_service_attempts a join public.ntes n on n.id=a.nte_id join private.nte_document_archive pdf on pdf.nte_id=n.id and pdf.version=a.version
 where a.id=p_attempt and a.nte_id=p_nte_id and a.signature is not null;
 return receipt;
end $$;

CREATE OR REPLACE FUNCTION public.record_nte_opened(p_nte_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a uuid:=telegram_private.actor();begin
 if not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 if exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=a) and private.nte_is_published(p_nte_id) then
  perform private.nte_event(p_nte_id,'Employee opened notice in HRIS',(select jsonb_build_object('recipient',a,'reference',private.nte_reference(n),'version',coalesce(n.approval_version,1)) from public.ntes n where n.id=p_nte_id),'nte-opened:'||p_nte_id||':'||a||':'||(select coalesce(approval_version,1) from public.ntes where id=p_nte_id));
 end if;
end $function$;

CREATE OR REPLACE FUNCTION public.submit_nte_explanation(p_nte_id uuid, p_explanation text, p_signature text, p_link text DEFAULT NULL::text, p_attachment text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.ntes;r private.nte_receipts;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 select * into n from public.ntes where id=p_nte_id for update;
 if n.id is null or n.recipient_employee_id<>public.current_hris_user_id() or n.status::text='Closed' or not private.nte_is_published(n.id) then raise exception 'Only the recipient may respond to this issued NTE' using errcode='42501';end if;
 select * into r from private.nte_receipts where nte_id=n.id for update;
 if r.nte_id is null then
   perform private.establish_nte_receipt(n,clock_timestamp(),n.recipient_employee_id,'Employee explanation','Written explanation submitted in HRIS');
   select * into strict r from private.nte_receipts where nte_id=n.id;
 end if;
 if r.closed_at is not null or clock_timestamp()>=r.deadline_exclusive or nullif(trim(n.employee_response),'') is not null then raise exception 'The regular response window is closed or a response is already recorded. Contact HR for further submissions.';end if;
 if nullif(trim(p_explanation),'') is null or length(p_explanation)>50000 or p_signature !~ '^data:image/png;base64,' or p_signature is null or length(p_signature)>1000000 then raise exception 'Written explanation and a valid signature are required';end if;
 if nullif(trim(p_link),'') is not null and (p_link !~ '^https://' or length(p_link)>2048) then raise exception 'Use a valid HTTPS attachment link';end if;
 if p_attachment is not null and (split_part(p_attachment,'/',1)<>n.id::text or not exists(select 1 from storage.objects where bucket_id='nte-response-attachments' and name=p_attachment and (metadata->>'size')::bigint<=5242880)) then raise exception 'Upload a valid attachment no larger than 5 MB';end if;
 perform set_config('app.nte_response_rpc','on',true);
 update private.nte_receipts set response_attachment=p_attachment where nte_id=n.id;
 update public.ntes set employee_response=trim(p_explanation),employee_response_evidence_url=nullif(trim(p_link),''),employee_response_signature_url=p_signature,response_date=clock_timestamp(),status='Response Submitted',response_stage='Explanation received — response period open' where id=n.id;
 perform private.nte_event(n.id,'Employee explanation submitted',jsonb_build_object('explanation',trim(p_explanation),'link',p_link,'attachment',p_attachment));
 perform private.nte_notify(n.id,'Explanation received','Your written explanation has been recorded. No decision has been made.',n.id||':response');
end $function$;

CREATE OR REPLACE FUNCTION private.nte_attachment_allowed(p_path text, p_write boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare nid uuid;
begin
 if auth.uid() is null then return false;end if;
 begin nid:=split_part(p_path,'/',1)::uuid;exception when invalid_text_representation then return false;end;
 if not private.can_view_nte(nid) then return false;end if;
 if not p_write then return exists(select 1 from private.nte_receipts where nte_id=nid and response_attachment=p_path)
 or exists(select 1 from public.ntes where id=nid and recipient_employee_id=public.current_hris_user_id());end if;
 return exists(select 1 from public.ntes n left join private.nte_receipts r on r.nte_id=n.id where n.id=nid and n.recipient_employee_id=public.current_hris_user_id() and r.closed_at is null and (r.nte_id is null or now()<r.deadline_exclusive) and n.status::text<>'Closed' and private.nte_is_published(n.id) and nullif(trim(n.employee_response),'') is null);
end $function$;

CREATE OR REPLACE FUNCTION public.get_nte_response_workflow(p_nte_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select jsonb_build_object('receipt',to_jsonb(r),'canRecordService',private.nte_service_can_record(n.id),
 'number',private.nte_reference(n),'wording',private.nte_receipt_wording(n),
 'employeeConfirmed',exists(select from private.nte_case_events e where e.nte_id=n.id and e.event in ('Employee confirmed receipt','Signed in person on HR device','Employee acknowledgment recorded by HR')) or coalesce(r.method='Employee acknowledgment',false) or exists(select from private.nte_service_attempts a where a.nte_id=n.id and a.outcome='signed'),
 'canReviewRefusal',private.nte_service_mode(public.current_hris_user_id())='manager',
 'formalRequired',exists(select from private.nte_formal_service f where f.nte_id=n.id and f.completed_at is null),
 'formalCompleted',(select f.completed_at from private.nte_formal_service f where f.nte_id=n.id),
 'assignee',(select h.full_name from private.nte_service_assignments a join public.hris_users h on h.id=a.assignee where a.nte_id=n.id and a.version=coalesce(n.approval_version,1) and n.recipient_employee_id<>public.current_hris_user_id()),
 'attempts',coalesce((select jsonb_agg((to_jsonb(a)-'signature')||jsonb_build_object('signed',a.signature is not null,'enteredBy',h.full_name) order by a.entered_at) from private.nte_service_attempts a join public.hris_users h on h.id=a.entered_by where a.nte_id=n.id and n.recipient_employee_id<>public.current_hris_user_id()),'[]'::jsonb),
 'published',private.nte_is_published(n.id),'isRecipient',n.recipient_employee_id=public.current_hris_user_id(),
 'canRespond',private.nte_is_published(n.id) and n.status::text<>'Closed' and r.closed_at is null and (r.nte_id is null or now()<r.deadline_exclusive) and nullif(trim(n.employee_response),'') is null and n.recipient_employee_id=public.current_hris_user_id(),
 'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from private.nte_case_events e where e.nte_id=n.id and (n.recipient_employee_id<>public.current_hris_user_id() or e.event in ('Receipt documented','Employee explanation submitted','Employee dashboard notification delivered','For Notice of Decision Drafting','Employee opened notice in HRIS','Employee confirmed receipt','Signed in person on HR device') or (e.event='Telegram alert sent' and e.details->>'recipient'=public.current_hris_user_id()::text))),'[]'::jsonb)) into result from public.ntes n left join private.nte_receipts r on r.nte_id=n.id where n.id=p_nte_id;
 return result;
end $function$;


create or replace function public.record_nte_receipt(p_nte_id uuid,p_received_at timestamptz default null,p_proof text default null) returns void
language plpgsql security definer set search_path='' as $$
declare n public.ntes; actor uuid:=public.current_hris_user_id(); entry uuid;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select * into strict n from public.ntes where id=p_nte_id for update;
 if not private.nte_is_published(n.id) or n.status::text='Closed' then raise exception 'Only an issued NTE may be acknowledged';end if;
 if n.recipient_employee_id=actor then
  perform private.establish_nte_receipt(n,clock_timestamp(),actor,'Employee acknowledgment','Employee acknowledged receipt in HRIS');
  perform private.nte_event(n.id,'Employee confirmed receipt',jsonb_build_object('employee',actor,'version',coalesce(n.approval_version,1),'reference',private.nte_reference(n),'wording',private.nte_receipt_wording(n)),n.id||':explicit-ack:'||coalesce(n.approval_version,1));
 else
  -- Earlier staff clients used this action as their explicit confirmation of documented service.
  perform private.nte_staff_case(n.id);
  if exists(select from private.nte_receipts where nte_id=n.id) then return;end if;
  if nullif(trim(p_proof),'') is null or p_received_at is null or p_received_at>clock_timestamp() or p_received_at<n.created_at then raise exception 'Enter the actual service time and proof';end if;
  perform private.nte_require_service(n,actor);
  insert into private.nte_service_attempts(id,nte_id,version,employee_id,outcome,actual_at,entered_by,server_name,location,notes,source)
  values(gen_random_uuid(),n.id,coalesce(n.approval_version,1),n.recipient_employee_id,'documented',p_received_at,actor,(select full_name from public.hris_users where id=actor),'See original service report',p_proof,'Legacy documented service') returning id into entry;
  perform private.nte_event(n.id,'Service report recorded',jsonb_build_object('attemptId',entry,'outcome','documented','actualAt',p_received_at));
  perform public.complete_nte_service(n.id,entry);
 end if;
end $$;

revoke all on function private.nte_reference(public.ntes),private.nte_receipt_wording(public.ntes),private.nte_require_service(public.ntes,uuid),private.nte_staff_case(uuid),private.establish_nte_receipt(public.ntes,timestamptz,uuid,text,text),private.nte_proof_access(text,boolean) from public,anon,authenticated;
grant execute on function private.nte_proof_access(text,boolean) to authenticated;
revoke all on function public.require_nte_formal_service(uuid),public.get_nte_document_archive(uuid),public.get_nte_signed_receipt(uuid,uuid),public.record_nte_attempt(uuid,uuid,text,timestamptz,jsonb),public.archive_nte_pdf(uuid,int,text),public.start_nte_signing(uuid,text),public.present_nte_for_signing(uuid,text) from public,anon,authenticated;
grant execute on function public.require_nte_formal_service(uuid),public.get_nte_document_archive(uuid),public.get_nte_signed_receipt(uuid,uuid),public.record_nte_attempt(uuid,uuid,text,timestamptz,jsonb),public.start_nte_signing(uuid,text) to authenticated;
grant execute on function public.archive_nte_pdf(uuid,int,text) to service_role;
grant execute on function public.present_nte_for_signing(uuid,text) to anon,authenticated;

-- One original delivery per employee-specific case. Authorized resends have independent send keys.
alter table private.nte_service_emails drop constraint nte_service_emails_nte_id_key,
 add column original_id uuid references private.nte_service_emails(id), add column requested_by uuid references public.hris_users(id),
 add column resend_reason text, add column provider_state text check(provider_state in ('delivered','bounced')),
 add column provider_reason text, add column internet_message_id text;
create unique index nte_service_one_original on private.nte_service_emails(nte_id) where original_id is null;
create index nte_service_mail_case on private.nte_service_emails(nte_id,created_at);
drop trigger nte_service_email on private.nte_receipts;
drop function private.queue_nte_service_email();
create or replace function private.nte_service_recipients(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.hris_users; head_id uuid; candidates uuid[]; head_email text;
 cfg private.nte_service_email_settings; copies text[]; problem text; bod_email text;
begin
 select * into e from public.hris_users where id=p_employee;
 select * into cfg from private.nte_service_email_settings where singleton;
 -- Prefer the explicit approved department head. For departments without a
 -- UNIT_HEAD, follow the employee's established reporting assignment.
 select array_agg(distinct o.user_id) into candidates from public.org_chart_assignments o
 join public.hris_users h on h.id=o.user_id and lower(h.status)='active' and not coalesce(h.is_duplicate,false)
 where o.department_id=e.department_id and o.business_unit_id=e.business_unit_id
 and o.organizational_level='UNIT_HEAD' and o.is_approved
 and o.effective_from<=current_date and (o.effective_until is null or o.effective_until>=current_date)
 and o.user_id<>e.id;
 if cardinality(candidates)=1 then head_id:=candidates[1];
 elsif cardinality(candidates)>1 then problem:='Department head assignment is ambiguous; HR must correct the organizational assignment';
 else head_id:=private.resolve_direct_manager_id(e.id);
 end if;
 select lower(trim(email)) into head_email from public.hris_users where id=head_id and id<>e.id;
 select lower(trim(h.email)) into bod_email from private.nte_followup_recipients f join public.hris_users h on lower(trim(h.email))=lower(trim(f.copy_email))
 where f.singleton and h.status='Active' and exists(select from public.user_roles ur where ur.user_id=h.id and ur.is_active and ur.role_id='Board of Director') limit 1;
 if bod_email is null then problem:=coalesce(problem,'Designated BOD recipient is missing or inactive');end if;
 if nullif(trim(e.first_name),'') is null or nullif(trim(e.last_name),'') is null then problem:=coalesce(problem,'Employee first or last name is missing');end if;
 if coalesce(e.email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Employee registered email is missing or invalid');end if;
 if coalesce(head_email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Department/reporting head email is missing or invalid');end if;
 if coalesce(cfg.hr_email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Designated HR email is missing or invalid');end if;
 select coalesce(array_agg(x order by x),'{}') into copies from (
 select distinct lower(trim(x)) x from unnest(array[head_email,cfg.hr_email,bod_email]) x
 where nullif(trim(x),'') is not null and lower(trim(x))<>lower(trim(e.email))) q;
 return jsonb_build_object('firstName',e.first_name,'lastName',e.last_name,'replyTo',lower(trim(cfg.hr_email)),'to',jsonb_build_array(lower(trim(e.email))),
 'cc',to_jsonb(copies),'headId',head_id,'routingError',problem);
end $$;

create function public.complete_nte_service(p_nte_id uuid,p_attempt uuid) returns void language plpgsql security definer set search_path='' as $$
declare n public.ntes; a private.nte_service_attempts; f private.nte_formal_service; actor uuid:=public.current_hris_user_id();
 route jsonb; ref text; d private.nte_service_emails; bu text;
begin
 n:=private.nte_staff_case(p_nte_id);
 select * into strict a from private.nte_service_attempts where id=p_attempt and nte_id=n.id and version=coalesce(n.approval_version,1);
 select * into strict f from private.nte_formal_service where nte_id=n.id for update;
 if f.completed_at is not null then
  if f.completed_attempt=p_attempt then return;end if;
  raise exception 'This case was already marked served';
 end if;
 if a.outcome not in ('documented','signed','refused_signature','refused_copy','courier_received') and not
 (a.outcome='external_ack' and a.source='Electronic receipt reviewed by HR' and f.required_at=a.entered_at) then raise exception 'Record delivery or review the tender and refusal before marking served';end if;
 if a.outcome in ('refused_signature','refused_copy') and private.nte_service_mode(actor)<>'manager' then raise exception 'An HR manager must review this refusal';end if;
 perform private.establish_nte_receipt(n,a.actual_at,actor,'Documented service','Recorded by HR: '||a.outcome);
 update private.nte_formal_service set completed_at=clock_timestamp(),completed_by=actor,completed_attempt=a.id where nte_id=n.id;
 perform private.nte_event(n.id,'HR marked NTE served',jsonb_build_object('attemptId',a.id,'outcome',a.outcome,'actualAt',a.actual_at,'version',a.version));
 ref:=private.nte_reference(n); route:=private.nte_service_recipients(n.recipient_employee_id);
 select b.name into bu from public.incident_reports i join public.business_units b on b.id=i.business_unit_id where i.id=n.incident_report_id;
 insert into private.nte_service_emails(nte_id,snapshot) values(n.id,route||jsonb_build_object('nteId',n.id,'number',ref,'html',n.body,
 'subject','NOTICE TO EXPLAIN: '||ref||' | '||upper(coalesce(route->>'lastName',''))||', '||upper(coalesce(route->>'firstName','')),
 'businessUnit',coalesce(bu,'TNG'),'servedAt',a.actual_at,'approvalVersion',a.version,'employeeId',n.recipient_employee_id))
 on conflict(nte_id) where original_id is null do nothing returning * into d;
 if found then perform private.nte_service_email_event(d,'Served NTE email queued');end if;
end $$;

create or replace function public.claim_nte_service_email(p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 select * into d from private.nte_service_emails where token=p_token and status='queued' and lease_until>now() for update;
 if not found then return null;end if;
 if nullif(d.snapshot->>'routingError','') is not null or nullif(d.snapshot->>'html','') is null then
  update private.nte_service_emails set status='failed',error_code=coalesce(d.snapshot->>'routingError','Saved notice is empty'),lease_until=null where id=d.id returning * into d;
  perform private.nte_service_email_failure(d);return null;
 end if;
 update private.nte_service_emails set status='sending' where id=d.id returning * into d;
 perform private.nte_service_email_event(d,'Served NTE email sending');
 return jsonb_build_object('id',d.id,'snapshot',d.snapshot,'payload',d.payload,'archivedPdf',case when d.payload is null then (select pdf from private.nte_document_archive where nte_id=d.nte_id and version=coalesce((d.snapshot->>'approvalVersion')::int,1)) end);
end $$;
create or replace function public.prepare_nte_service_email(p_token uuid,p_payload jsonb,p_pdf_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 select * into d from private.nte_service_emails where token=p_token and status='sending' and lease_until>now() for update;
 if not found then return null;end if;
 if d.payload is not null then return d.payload;end if;
 if d.provider_attempt_at is not null then raise exception 'Cannot replace attempted email';end if;
 if p_payload->'to' is distinct from d.snapshot->'to' or p_payload->'cc' is distinct from d.snapshot->'cc'
 or p_payload->>'subject' is distinct from coalesce(d.snapshot->>'subject','Confidential | Notice to Explain')
 or (d.snapshot ? 'replyTo' and p_payload->>'reply_to' is distinct from d.snapshot->>'replyTo')
 or jsonb_array_length(p_payload->'attachments')<>1 or coalesce(p_payload->'attachments'->0->>'content','') not like 'JVBERi0%'
 or p_pdf_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid served email payload';end if;
 perform public.archive_nte_pdf(d.nte_id,coalesce((d.snapshot->>'approvalVersion')::int,1),p_payload->'attachments'->0->>'content');
 -- Use the first archived bytes even if the employee downloaded while the worker rendered.
 select jsonb_set(p_payload,'{attachments,0,content}',to_jsonb(a.pdf)),a.sha256 into p_payload,p_pdf_hash
 from private.nte_document_archive a where a.nte_id=d.nte_id and a.version=coalesce((d.snapshot->>'approvalVersion')::int,1);
 update private.nte_service_emails set payload=p_payload,pdf_hash=p_pdf_hash where id=d.id;
 return p_payload;
end $$;
create or replace function private.nte_service_email_event(d private.nte_service_emails,p_event text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.nte_event(d.nte_id,p_event,jsonb_build_object('serviceEmail',true,'deliveryId',d.id,
 'status',coalesce(d.provider_state,d.status),'subject',coalesce(d.payload->>'subject',d.snapshot->>'subject','Confidential | Notice to Explain'),'originalId',d.original_id,'to',d.snapshot->'to','cc',d.snapshot->'cc','servedAt',d.snapshot->'servedAt',
 'attemptedAt',d.attempted_at,'sentAt',d.sent_at,'providerId',d.provider_id,'pdfSha256',d.pdf_hash,'error',d.error_code),
 d.id||':'||p_event||':'||d.attempts);
end $$;
create or replace function public.get_nte_service_email(p_nte_id uuid,p_include_pdf boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d private.nte_service_emails; is_employee boolean; can_retry boolean;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select recipient_employee_id=public.current_hris_user_id() into is_employee from public.ntes where id=p_nte_id;
 select * into d from private.nte_service_emails where nte_id=p_nte_id and original_id is null;
 if not found then return null;end if;
 can_retry:=not is_employee and private.can_issue_nte() and d.status in ('failed','review') and (d.provider_attempt_at is null or d.provider_attempt_at>=now()-interval '23 hours');
 return jsonb_build_object('id',d.id,'status',coalesce(d.provider_state,d.status),'subject',coalesce(d.payload->>'subject',d.snapshot->>'subject','Confidential | Notice to Explain'),'providerId',case when not is_employee then d.provider_id end,'servedAt',d.snapshot->'servedAt','sentAt',d.sent_at,
 'attemptedAt',d.attempted_at,'to',d.snapshot->'to','cc',case when is_employee then null else d.snapshot->'cc' end,
 'error',case when is_employee then null else coalesce(d.provider_reason,d.error_code) end,
 'canResend',not is_employee and private.can_issue_nte() and d.status='sent' and d.pdf_hash is not null,
 'history',case when not is_employee then (select jsonb_agg(jsonb_build_object('id',x.id,'subject',coalesce(x.payload->>'subject',x.snapshot->>'subject','Confidential | Notice to Explain'),
 'to',x.snapshot->'to','cc',x.snapshot->'cc','sentAt',x.sent_at,'providerId',x.provider_id,'status',coalesce(x.provider_state,x.status),'reason',coalesce(x.provider_reason,x.error_code),
 'attachment',x.payload->'attachments'->0->>'filename','sha256',x.pdf_hash,'resend',x.original_id is not null,'requestedBy',u.full_name,'resendReason',x.resend_reason)
 order by x.created_at) from private.nte_service_emails x left join public.hris_users u on u.id=x.requested_by where x.nte_id=p_nte_id) end,'canRetry',can_retry,
 'hasPdf',d.pdf_hash is not null,'pdfSha256',d.pdf_hash,'attachment',case when p_include_pdf then d.payload->'attachments'->0 else null end);
end $$;
create or replace function public.retry_nte_service_email(p_nte_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; recipients jsonb;
begin
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id)
 or exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=public.current_hris_user_id()) then raise exception 'Only authorized HR/Admin may retry this email' using errcode='42501';end if;
 if not exists(select 1 from private.nte_service_email_settings where singleton and enabled) then raise exception 'Service email delivery is temporarily paused';end if;
 select * into d from private.nte_service_emails where nte_id=p_nte_id and original_id is null for update;
 if not found or d.status not in ('failed','review') then raise exception 'Only a failed service email can be retried';end if;
 if d.provider_attempt_at<now()-interval '23 hours' then raise exception 'Safe retry window ended. Check provider history before any further action; automatic resend is blocked to prevent a duplicate.';end if;
 if d.provider_attempt_at is null then
  select private.nte_service_recipients(recipient_employee_id) into recipients from public.ntes where id=p_nte_id;
  if nullif(recipients->>'routingError','') is not null then raise exception '%',recipients->>'routingError';end if;
  -- Routing corrections are allowed before any provider attempt; preserve the
  -- original service date/document and any already rendered PDF bytes.
  if d.snapshot ? 'subject' and d.payload is null and (nullif(d.snapshot->>'firstName','') is null or nullif(d.snapshot->>'lastName','') is null) then
   update private.nte_service_emails set snapshot=snapshot||jsonb_build_object('firstName',recipients->'firstName','lastName',recipients->'lastName','subject','NOTICE TO EXPLAIN: '||(snapshot->>'number')||' | '||upper(recipients->>'lastName')||', '||upper(recipients->>'firstName')) where id=d.id;
  end if;
  update private.nte_service_emails set snapshot=snapshot||(recipients-'firstName'-'lastName'),
   payload=case when payload is null then null else payload||jsonb_build_object('to',recipients->'to','cc',recipients->'cc') || case when snapshot ? 'subject' then jsonb_build_object('reply_to',recipients->'replyTo') else '{}'::jsonb end end
  where id=d.id;
 end if;
 update private.nte_service_emails set status='queued',token=null,lease_until=null,error_code=null where id=d.id returning * into d;
 -- New dispatch attempts remain monotonic for activity-log deduplication.
 perform private.nte_event(d.nte_id,'Served NTE email retry requested',jsonb_build_object('serviceEmail',true,'status','queued','to',d.snapshot->'to','cc',d.snapshot->'cc'));
 -- A manual retry is itself authorized even if earlier worker reachability
 -- failures exceeded the automatic dispatch limit.
 update private.nte_service_emails set lease_until=now()+interval '5 minutes',token=gen_random_uuid(),attempted_at=now(),attempts=attempts+1 where id=d.id returning * into d;
 perform net.http_post(url:='https://hris.thenextperience.com/api/cron/approval-reminders',body:=jsonb_build_object('kind','nte-service','token',d.token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end $$;

create function public.resend_nte_copy(p_nte_id uuid,p_command uuid,p_reason text) returns uuid language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; orig private.nte_service_emails; route jsonb; actor uuid:=public.current_hris_user_id();
begin
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id) or exists(select from public.ntes where id=p_nte_id and recipient_employee_id=actor) then raise exception 'Only authorized HR may resend' using errcode='42501';end if;
 if nullif(trim(p_reason),'') is null or length(p_reason)>1000 or p_command is null then raise exception 'Enter the reason for this resend';end if;
 select * into strict orig from private.nte_service_emails where nte_id=p_nte_id and original_id is null for update;
 select * into d from private.nte_service_emails where id=p_command;
 if found then
  if d.original_id=orig.id and d.requested_by=actor then return d.id;end if;
  raise exception 'Resend reference already used';
 end if;
 if orig.status<>'sent' or orig.pdf_hash is null then raise exception 'The original copy has not been sent';end if;
 if exists(select from private.nte_service_emails where original_id=orig.id and status in ('queued','sending','review')) then raise exception 'An earlier resend is pending review or delivery';end if;
 select private.nte_service_recipients(recipient_employee_id) into route from public.ntes where id=p_nte_id;
 if route->>'routingError' is not null then raise exception '%',route->>'routingError';end if;
 insert into private.nte_service_emails(id,nte_id,original_id,snapshot,payload,pdf_hash,requested_by,resend_reason)
 values(p_command,p_nte_id,orig.id,orig.snapshot||(route-'firstName'-'lastName'),
 orig.payload||jsonb_build_object('to',route->'to','cc',route->'cc','reply_to',route->>'replyTo') ||
 case when orig.internet_message_id is null then '{}'::jsonb else
  jsonb_build_object('headers',coalesce(orig.payload->'headers','{}'::jsonb)||jsonb_build_object('In-Reply-To',orig.internet_message_id,'References',orig.internet_message_id)) end,
 orig.pdf_hash,actor,trim(p_reason)) returning * into d;
 perform private.nte_service_email_event(d,'HR requested resend of served PDF');
 return d.id;
end $$;

-- A provider delivery ID is not an RFC email Message-ID. Thread a resend only to a known original.
create function public.note_nte_email_message_id(p_provider_id text,p_message_id text) returns void
language sql security definer set search_path='' as $$
 update private.nte_service_emails set internet_message_id=p_message_id
 where provider_id=p_provider_id and status='sent' and internet_message_id is null
 and length(p_message_id)<=255 and p_message_id ~ '^<[^[:space:]<>@]+@[^[:space:]<>@]+>$'
$$;
revoke all on function public.note_nte_email_message_id(text,text) from public,anon,authenticated;
grant execute on function public.note_nte_email_message_id(text,text) to service_role;

create function public.update_nte_email_delivery(p_provider_id text,p_state text,p_reason text default null) returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 if p_state not in ('delivered','bounced') or p_state is null then return;end if;
 update private.nte_service_emails set provider_state=p_state,provider_reason=left(p_reason,250)
 where provider_id=p_provider_id and status='sent' and provider_state is distinct from p_state and provider_state is distinct from 'bounced' returning * into d;
 if found then perform private.nte_service_email_event(d,'Email provider reported '||p_state);end if;
end $$;
revoke all on function public.complete_nte_service(uuid,uuid),public.resend_nte_copy(uuid,uuid,text),public.update_nte_email_delivery(text,text,text) from public,anon,authenticated;
grant execute on function public.complete_nte_service(uuid,uuid),public.resend_nte_copy(uuid,uuid,text) to authenticated;
grant execute on function public.update_nte_email_delivery(text,text,text) to service_role;

create function public.complete_nte_electronic_service(p_nte_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare n public.ntes; actor uuid:=public.current_hris_user_id(); receipt private.nte_receipts; entry uuid; reviewed timestamptz:=clock_timestamp();
begin
 n:=private.nte_staff_case(p_nte_id);
 if exists(select from private.nte_formal_service where nte_id=n.id and completed_at is not null) then return;end if;
 if exists(select from private.nte_formal_service where nte_id=n.id) then raise exception 'Complete the required formal service';end if;
 select * into strict receipt from private.nte_receipts where nte_id=n.id and method in ('Employee acknowledgment','Employee explanation','External acknowledgment');
 insert into private.nte_formal_service(nte_id,version,required_by,required_at) values(n.id,coalesce(n.approval_version,1),actor,reviewed);
 insert into private.nte_service_attempts(id,nte_id,version,employee_id,outcome,actual_at,entered_at,entered_by,server_name,location,notes,source)
 values(gen_random_uuid(),n.id,coalesce(n.approval_version,1),n.recipient_employee_id,'external_ack',receipt.received_at,reviewed,actor,(select full_name from public.hris_users where id=actor),'HRIS',receipt.proof,'Electronic receipt reviewed by HR') returning id into entry;
 perform public.complete_nte_service(n.id,entry);
end $$;
revoke all on function public.complete_nte_electronic_service(uuid) from public,anon; grant execute on function public.complete_nte_electronic_service(uuid) to authenticated;
create or replace function public.retry_nte_copy_delivery(p_delivery uuid) returns void
language plpgsql security definer set search_path='' as $$
declare p_nte_id uuid; d private.nte_service_emails; recipients jsonb;
begin
 select nte_id into strict p_nte_id from private.nte_service_emails where id=p_delivery;
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id)
 or exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=public.current_hris_user_id()) then raise exception 'Only authorized HR/Admin may retry this email' using errcode='42501';end if;
 if not exists(select 1 from private.nte_service_email_settings where singleton and enabled) then raise exception 'Service email delivery is temporarily paused';end if;
 select * into d from private.nte_service_emails where id=p_delivery for update;
 if not found or d.status not in ('failed','review') then raise exception 'Only a failed service email can be retried';end if;
 if d.provider_attempt_at<now()-interval '23 hours' then raise exception 'Safe retry window ended. Check provider history before any further action; automatic resend is blocked to prevent a duplicate.';end if;
 if d.provider_attempt_at is null then
  select private.nte_service_recipients(recipient_employee_id) into recipients from public.ntes where id=p_nte_id;
  if nullif(recipients->>'routingError','') is not null then raise exception '%',recipients->>'routingError';end if;
  -- Routing corrections are allowed before any provider attempt; preserve the
  -- original service date/document and any already rendered PDF bytes.
  update private.nte_service_emails set snapshot=snapshot||(recipients-'firstName'-'lastName'),
   payload=case when payload is null then null else payload||jsonb_build_object('to',recipients->'to','cc',recipients->'cc') || case when snapshot ? 'subject' then jsonb_build_object('reply_to',recipients->'replyTo') else '{}'::jsonb end end
  where id=d.id;
 end if;
 update private.nte_service_emails set status='queued',token=null,lease_until=null,error_code=null where id=d.id returning * into d;
 -- New dispatch attempts remain monotonic for activity-log deduplication.
 perform private.nte_event(d.nte_id,'Served NTE email retry requested',jsonb_build_object('serviceEmail',true,'status','queued','to',d.snapshot->'to','cc',d.snapshot->'cc'));
 -- A manual retry is itself authorized even if earlier worker reachability
 -- failures exceeded the automatic dispatch limit.
 update private.nte_service_emails set lease_until=now()+interval '5 minutes',token=gen_random_uuid(),attempted_at=now(),attempts=attempts+1 where id=d.id returning * into d;
 perform net.http_post(url:='https://hris.thenextperience.com/api/cron/approval-reminders',body:=jsonb_build_object('kind','nte-service','token',d.token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end $$;
revoke all on function public.retry_nte_copy_delivery(uuid) from public,anon; grant execute on function public.retry_nte_copy_delivery(uuid) to authenticated;

CREATE OR REPLACE FUNCTION private.nte_service_report(p_day date, p_weekly boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with workload as (
    select c.*,coalesce(p.sent,0) as reminders,coalesce(p.service_due,(f.required_at at time zone 'Asia/Manila')::date) service_due,
      (f.nte_id is not null or (c.awaiting and (coalesce(p.sent,0)>=3 or coalesce(p.attempt_days,0)>=3))) as serve
    from private.nte_followup_cases c left join private.nte_formal_service f on f.nte_id=c.id and f.version=c.version and f.completed_at is null left join private.nte_ack_progress(p_day) p
      on p.nte_id=c.id and p.version=c.version
  ), tasks as (
    select w.*,case
      when serve then 'Serve personally and record the service time and proof in HRIS'
      when awaiting then 'Awaiting receipt — employee reminders in progress'
      when decision_status in ('Draft','Rejected') then 'Review and complete the decision draft'
      when decision_status='Pending Approval' then 'Follow up on decision approval'
      when decision_status in ('Issued','Pending Acknowledgement','Approved','Acknowledged') then coalesce(implementation,'Follow up on the decision and its implementation')
      when closed_at is not null then 'Review the case for decision'
      when status='Response Submitted' then 'Review the written explanation'
      when status='Hearing Scheduled' then 'Follow up on the scheduled hearing'
      when deadline_exclusive is not null then 'Monitor the written-explanation deadline'
      when status='PendingApproval' then 'Follow up on NTE approval'
      when status='Draft' then 'Complete or revise the NTE draft'
      when status='Approved' then 'Check issuance of the approved NTE'
      else 'Review case status in HRIS' end as action
    from workload w where serve or p_weekly
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'number',nte_number,'employee',employee,
    'serve',serve,'ageDays',greatest(0,p_day-(age_from at time zone 'Asia/Manila')::date),'ageBasis',age_basis,
    'serviceDays',p_day-service_due,'reminders',reminders,'action',action,'deadline',case when closed_at is null then deadline_exclusive-interval '1 millisecond' end)
    order by serve desc,action,age_from,id),'[]'::jsonb) from tasks
$function$;

CREATE OR REPLACE FUNCTION private.nte_service_worklist()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := public.current_hris_user_id();
  mode text := private.nte_service_mode(actor);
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
    select c.* from candidates c where private.can_view_nte(c.id) and private.nte_is_published(c.id)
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
      'recipient',w.recipient_employee_id,'unitId',w.business_unit_id,'unit',w.unit,'days',w.days,
      'assignee',w.assignee,'owner',w.owner_name,'remindedAt',w.reminded_at,'receivedAt',w.received_at,
      'recordedBy',w.recorded_by,'method',w.method,'employeeTelegram',w.telegram_state,
      'canRecord',mode in ('staff','manager') and not w.has_receipt)
      order by w.has_receipt,w.days desc nulls last,w.age desc nulls last,w.received_at desc nulls last,w.id) from work w),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'eligible',notices)
      order by full_name,id) from roster),'[]')
  ) into result;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION private.manage_nte_service(p_command uuid, p_action text, p_cases jsonb, p_assignee uuid, p_telegram boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.current_hris_user_id(); mode text:=private.nte_service_mode(actor);
  args jsonb:=jsonb_build_array(p_action,p_cases,p_assignee,p_telegram); previous private.nte_service_commands;
  item jsonb; notice public.ntes; assignment private.nte_service_assignments; eligible_ids uuid[];
  target uuid; job_key text; affected integer:=0; alerted integer:=0; queued integer:=0; v_result jsonb;
begin
  if auth.uid() is null or mode is null or mode not in ('manager','staff') or p_action is null
    or p_action not in ('assign','remind','employee_link') or (p_action<>'employee_link' and mode<>'manager') then
    raise exception 'Only authorized HR can perform this action.' using errcode='42501';
  end if;
  if p_command is null or p_cases is null or jsonb_typeof(p_cases)<>'array' or jsonb_array_length(p_cases)=0
    or (p_action='employee_link' and jsonb_array_length(p_cases)<>1)
    or (p_action='assign' and p_assignee is null) then raise exception 'Select the notices and an eligible staff member for assignment.'; end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(p_cases) x)<>jsonb_array_length(p_cases) then
    raise exception 'Each selected notice must appear once.'; end if;
  insert into private.nte_service_commands(id,actor,action,arguments) values(p_command,actor,p_action,args)
    on conflict(id) do nothing;
  if not found then
    select * into previous from private.nte_service_commands where id=p_command;
    if previous.actor<>actor or previous.arguments<>args then raise exception 'Action reference already used.'; end if;
    return previous.result;
  end if;
  select array_agg((v->>'id')::uuid) into eligible_ids from jsonb_array_elements(
    private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) v;
  for item in select value from jsonb_array_elements(p_cases) order by value->>'id' loop
    select * into notice from public.ntes where id=(item->>'id')::uuid for update;
    if not found or not private.can_view_nte(notice.id) or not private.nte_service_eligible(actor,notice.id)
      or not private.nte_is_published(notice.id) then raise exception 'A selected notice is unavailable.' using errcode='42501'; end if;
    if not coalesce(notice.id=any(eligible_ids),false) or (not exists(select from private.nte_followup_cases f where f.id=notice.id and f.awaiting) and not exists(select from private.nte_formal_service f where f.nte_id=notice.id and f.completed_at is null))
      or coalesce(notice.approval_version,1) is distinct from (item->>'version')::int then
      raise exception 'A notice has changed or has already been received. Refresh this list.'; end if;
    insert into private.nte_service_assignments(nte_id,version) values(notice.id,coalesce(notice.approval_version,1))
      on conflict(nte_id,version) do nothing;
    select * into strict assignment from private.nte_service_assignments where nte_id=notice.id and version=coalesce(notice.approval_version,1) for update;
    if assignment.revision is distinct from (item->>'revision')::int then raise exception 'Another person updated a selected notice. Refresh this list.'; end if;
    if mode='staff' and assignment.assignee is distinct from actor then raise exception 'This notice is assigned to another staff member.' using errcode='42501'; end if;
    if p_action='assign' then
      if not private.nte_service_eligible(p_assignee,notice.id) then raise exception 'Select an HR staff member with access to every selected notice.'; end if;
      if assignment.assignee=p_assignee then continue; end if;
      update private.nte_service_assignments set assignee=p_assignee,assigned_by=actor,assigned_at=now(),reminded_at=null,staff_command=p_command,revision=revision+1
        where nte_id=notice.id and version=assignment.version;
      perform private.nte_event(notice.id,'Personal service assigned',jsonb_build_object('assignee',p_assignee,'previousAssignee',assignment.assignee,'assigneeName',(select full_name from public.hris_users where id=p_assignee),'assignedBy',(select full_name from public.hris_users where id=actor)));
    elsif p_action='remind' then
      if assignment.assignee is null or not private.nte_service_eligible(assignment.assignee,notice.id) then
        raise exception 'Assign all selected notices to eligible HR staff before sending reminders.'; end if;
      update private.nte_service_assignments set reminded_at=now(),staff_command=p_command,revision=revision+1 where nte_id=notice.id and version=assignment.version;
      perform private.nte_event(notice.id,'Personal service reminder requested',jsonb_build_object('assignee',assignment.assignee));
    else
      target:=notice.recipient_employee_id;
      job_key:='nte-service-link:'||p_command;
      perform telegram_private.enqueue(target,'nte_service_link',job_key,notice.id,'/feedback/nte/'||notice.id,jsonb_build_object('version',assignment.version));
      if not exists(select from telegram_private.jobs where user_id=target and event_key=job_key and chat_id>0) then
        raise exception 'The employee needs a linked private Telegram account with HRIS alerts enabled. Personal service is still available.'; end if;
      update private.nte_service_assignments set employee_command=p_command,revision=revision+1 where nte_id=notice.id and version=assignment.version;
      perform private.nte_event(notice.id,'Employee Telegram notice queued',jsonb_build_object('recipient',target));
      queued:=queued+1;
    end if;
    affected:=affected+1;
  end loop;
  if p_action in ('assign','remind') then
    for target in select distinct assignee from private.nte_service_assignments where staff_command=p_command loop
      insert into public.notifications(user_id,type,title,message,link,is_read,related_entity_id,dedupe_key)
        values(target::text,'NTE_SERVICE_TASK',case p_action when 'assign' then 'Personal service assigned' else 'Personal service reminder' end,
        'Open the personal service list on your dashboard to review your assigned notices.','/dashboard#nte-personal-service',false,p_command::text,'nte-service:'||p_command);
      alerted:=alerted+1;
      if p_telegram then
        job_key:='nte-service-staff:'||p_command;
        perform telegram_private.enqueue(target,case p_action when 'assign' then 'hr_service_assigned' else 'hr_service_reminder' end,
          job_key,p_command,'/dashboard#nte-personal-service');
        if exists(select from telegram_private.jobs where user_id=target and event_key=job_key and chat_id>0) then queued:=queued+1; end if;
      end if;
    end loop;
  end if;
  v_result:=jsonb_build_object('affected',affected,'notified',alerted,'telegramQueued',queued);
  update private.nte_service_commands set result=v_result where id=p_command;
  return v_result;
end $function$;

CREATE OR REPLACE FUNCTION telegram_private.enqueue(p_user uuid, p_category text, p_key text, p_entity uuid DEFAULT NULL::uuid, p_path text DEFAULT '/notifications'::text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if p_category='nte_issued' and not exists(select from telegram_private.accounts a where a.user_id=p_user and a.chat_id>0) then return;end if;
 if p_category='guest_manager_request' and not guest_pulse.manager_pending(p_user,p_entity) then return;end if;
 if p_category not in ('guest_manager_request','loan_ack','nte_issued') and telegram_private.alert_mode(p_user)='approvals' then
  if p_category='digest' then
   p_category:='approval_digest';p_payload:=telegram_private.approval_summary(p_user);p_path:='/notifications?view=actions';
   if p_payload='{}'::jsonb then return;end if;
  elsif p_category<>'oncall' then return;
  end if;
 end if;
 insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
 select a.user_id,a.chat_id,'notification',p_category,p_key,p_entity,p_path,p_payload
 from telegram_private.accounts a join public.hris_users h on h.id=a.user_id
 where a.user_id=p_user and lower(h.status)='active' and (p_category<>'nte_issued' or a.chat_id>0)
 on conflict(user_id,event_key) do nothing;
end $function$
;
CREATE OR REPLACE FUNCTION telegram_private.deliverable(j telegram_private.jobs)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if j.category='nte_issued' then
    return j.chat_id>0 and exists(select from telegram_private.accounts a join public.hris_users h on h.id=a.user_id and h.status='Active' join public.ntes n on n.id=j.entity_id and n.recipient_employee_id=a.user_id
      where a.user_id=j.user_id and a.chat_id=j.chat_id and n.status::text='Issued');
  end if;
  if j.category in ('hr_service_assigned','hr_service_reminder','nte_service_link') then
    if telegram_private.alert_mode(j.user_id)='approvals' or not exists(select from telegram_private.accounts a
      join public.hris_users h on h.id=a.user_id and h.status='Active'
      where a.user_id=j.user_id and a.chat_id=j.chat_id and a.chat_id>0) then return false; end if;
    if j.category='nte_service_link' then
      return exists(select from private.nte_followup_cases f join private.nte_service_assignments a on a.nte_id=f.id and a.version=f.version
        where f.id=j.entity_id and f.recipient_employee_id=j.user_id and f.awaiting and 'nte-service-link:'||a.employee_command=j.event_key);
    end if;
    return exists(select from private.nte_service_assignments a join private.nte_followup_cases f on f.id=a.nte_id and f.version=a.version and (f.awaiting or exists(select from private.nte_formal_service r where r.nte_id=f.id and r.version=f.version and r.completed_at is null))
      where a.staff_command=j.entity_id and a.assignee=j.user_id and private.nte_service_eligible(j.user_id,a.nte_id));
  end if;
  return telegram_private.deliverable_before_nte_service(j);
end $function$
;

create table private.nte_notice_contacts (
 employee uuid primary key references public.hris_users(id), verified_email text, verified_at timestamptz,
 challenge_email text, challenge_hash text, challenge_id uuid, requested_at timestamptz, remaining smallint
);
alter table private.nte_notice_contacts enable row level security;
revoke all on private.nte_notice_contacts from public,anon,authenticated;
create function private.verified_nte_email(uid uuid) returns text language sql stable security definer set search_path='' as $$
 select lower(trim(h.email)) from public.hris_users h left join auth.users a on h.auth_user_id=a.id
 left join private.nte_notice_contacts c on c.employee=h.id
 where h.id=uid and h.status='Active' and nullif(trim(h.email),'') is not null and
 ((a.email_confirmed_at is not null and lower(trim(a.email))=lower(trim(h.email))) or lower(trim(h.email))=c.verified_email)
$$;
create function public.my_nte_notice_contact() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('employeeId',h.id,'email',h.email,'verified',private.verified_nte_email(h.id) is not null)
 from public.hris_users h where h.id=public.current_hris_user_id() and h.status='Active' and auth.uid() is not null
$$;
create function public.begin_nte_email_verification(p_employee uuid,p_code text) returns text language plpgsql security definer set search_path='' as $$
declare address text; salt uuid:=gen_random_uuid();
begin
 select lower(trim(email)) into strict address from public.hris_users where id=p_employee and status='Active';
 if address is null or address !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then raise exception 'Ask HR to correct your recorded email';end if;
 insert into private.nte_notice_contacts(employee) values(p_employee) on conflict do nothing;
 update private.nte_notice_contacts set challenge_id=salt,challenge_email=address,challenge_hash=encode(sha256(convert_to(salt::text||p_code,'UTF8')),'hex'),requested_at=clock_timestamp(),remaining=5
 where employee=p_employee and (requested_at is null or requested_at<clock_timestamp()-interval '90 seconds');
 if not found then raise exception 'Please wait 90 seconds before requesting another code';end if;
 return address;
end $$;
create function public.confirm_nte_email_code(p_code text) returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.current_hris_user_id(); c private.nte_notice_contacts;
begin
 if auth.uid() is null then return false;end if;
 select * into c from private.nte_notice_contacts where employee=uid and requested_at>now()-interval '10 minutes' and remaining>0 for update;
 if not found then return false;end if;
 update private.nte_notice_contacts set remaining=remaining-1 where employee=uid;
 if p_code is null or p_code !~ '^[0-9]{6}$' or c.challenge_hash is distinct from encode(sha256(convert_to(c.challenge_id::text||p_code,'UTF8')),'hex')
 or not exists(select from public.hris_users h where h.id=uid and h.status='Active' and lower(trim(h.email))=c.challenge_email) then return false;end if;
 update private.nte_notice_contacts set verified_email=c.challenge_email,verified_at=clock_timestamp(),remaining=0,challenge_hash=null where employee=uid;
 update private.nte_email_deliveries d set status='queued',expires_at=null,error_code=null where kind='issued' and status='review' and error_code='Awaiting employee email verification'
 and exists(select from public.ntes n where n.id=d.nte_id and n.recipient_employee_id=uid and n.status::text='Issued');
 return true;
end $$;
create trigger nte_issue_email after insert or update of status on public.ntes for each row execute function private.queue_nte_issue_email();

CREATE OR REPLACE FUNCTION public.claim_nte_employee_email(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d private.nte_email_deliveries; msg jsonb; cases jsonb;
begin
  select * into d from private.nte_email_deliveries where token=p_token and status='queued' and expires_at>now() for update;
  if not found then return null; end if;
  if d.kind='issued' and not exists(select from public.ntes n where n.id=d.nte_id and private.verified_nte_email(n.recipient_employee_id) is not null) then
   update private.nte_email_deliveries set status='review',error_code='Awaiting employee email verification' where id=d.id;
   perform private.nte_event(d.nte_id,'Release alert awaiting verified email','{}','nte-release-unverified:'||d.id);
   return null;
  end if;
  if d.kind in ('issued','reminder') then return private.claim_original_nte_employee_email(p_token); end if;
  if not private.nte_email_eligible(d) then
    update private.nte_email_deliveries set status='cancelled' where id=d.id; return null;
  end if;
  if d.kind='ack_reminder' then
    select jsonb_build_object('kind',d.kind,'email',c.email,'name',c.employee,'number',c.nte_number,'nteId',c.id)
      into msg from private.nte_followup_cases c where c.id=d.nte_id;
    if coalesce(msg->>'email','') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then
      update private.nte_email_deliveries set status='review',error_code='Missing valid employee email' where id=d.id;return null;
    end if;
    if d.payload is not null and d.payload->>'email' is distinct from msg->>'email' then
      update private.nte_email_deliveries set status='review',error_code='Employee email changed' where id=d.id;return null;
    end if;
  else
    cases:=private.nte_service_report(d.followup_day,d.kind='weekly_report');
    select jsonb_build_object('kind',d.kind,'day',d.followup_day,'email',hr_email,'cc',copy_email,'cases',cases)
      into strict msg from private.nte_followup_recipients where singleton;
  end if;
  update private.nte_email_deliveries set status='sending',payload=coalesce(payload,msg) where id=d.id;
  return jsonb_build_object('id',d.id,'payload',coalesce(d.payload,msg));
end $function$;

revoke all on function public.my_nte_notice_contact(),public.confirm_nte_email_code(text),public.begin_nte_email_verification(uuid,text),private.verified_nte_email(uuid) from public,anon,authenticated;
grant execute on function public.my_nte_notice_contact(),public.confirm_nte_email_code(text) to authenticated;
grant execute on function public.begin_nte_email_verification(uuid,text) to service_role;
notify pgrst,'reload schema';
