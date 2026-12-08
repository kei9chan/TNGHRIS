-- Keep service attempts, receipt, and HR's completion decision independent.
create table private.nte_formal_service (
 nte_id uuid primary key references public.ntes(id), version integer not null,
 required_at timestamptz not null default now(), required_by uuid not null references public.hris_users(id),
 completed_at timestamptz, completed_by uuid references public.hris_users(id), completed_attempt uuid
);
create table private.nte_service_attempts (
 id uuid primary key, nte_id uuid not null references public.ntes(id), version integer not null,
 employee_id uuid not null references public.hris_users(id), outcome text not null check(outcome in
 ('documented','signed','refused_signature','refused_copy','unavailable','courier','courier_received','external_ack','correction')),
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
 if p_command is null or p_outcome is null or p_outcome not in ('signed','refused_signature','refused_copy','unavailable','courier','courier_received','external_ack','correction')
 or nullif(trim(p_details->>'server'),'') is null or nullif(trim(p_details->>'location'),'') is null or length(p_details::text)>24000 then raise exception 'Enter the server, place and outcome';end if;
 if p_outcome in ('refused_signature','refused_copy','unavailable','external_ack','correction','signed','courier_received') and nullif(trim(p_details->>'notes'),'') is null then raise exception 'Describe the outcome and evidence';end if;
 if p_outcome='courier' and (nullif(trim(p_details->>'carrier'),'') is null or nullif(trim(p_details->>'tracking'),'') is null or file_path is null) then raise exception 'Enter the carrier and tracking number and attach dispatch proof';end if;
 if file_path is not null and (split_part(file_path,'/',1)<>n.id::text or split_part(file_path,'/',2)<>auth.uid()::text or not exists(select from storage.objects where bucket_id='nte-service-proof' and name=file_path)) then raise exception 'Upload the proof to this case';end if;
 if p_outcome='courier_received' and (file_path is null or related is null or not exists(select from private.nte_service_attempts a where a.id=related and a.nte_id=n.id and a.outcome='courier' and a.actual_at<=p_actual_at)) then raise exception 'Select the dispatch and upload proof of delivery';end if;
 if p_outcome='external_ack' and (p_details->>'method' is null or p_details->>'method' not in ('Employee email reply','Employee written explanation','Other explicit acknowledgment') or file_path is null or p_details->>'humanVerified' is distinct from 'true') then raise exception 'Attach and verify the employee’s own reply or acknowledgment';end if;
 if p_outcome='correction' and not exists(select from private.nte_service_attempts a where a.id=related and a.nte_id=n.id) then raise exception 'Select the original entry for correction';end if;
 if p_outcome not in ('correction','external_ack') then
  if exists(select from private.nte_formal_service where nte_id=n.id and completed_at is not null) then raise exception 'Service is already complete. Add a dated correction instead';end if;
  perform private.nte_require_service(n,actor);
 end if;
 insert into private.nte_service_attempts(id,nte_id,version,employee_id,outcome,actual_at,entered_by,server_name,location,notes,witnesses,carrier,tracking,attachment,prior_attempt,source)
 values(p_command,n.id,coalesce(n.approval_version,1),n.recipient_employee_id,p_outcome,p_actual_at,actor,trim(p_details->>'server'),
 trim(p_details->>'location'),p_details->>'notes',p_details->>'witnesses',p_details->>'carrier',p_details->>'tracking',file_path,related,coalesce(nullif(p_details->>'method',''),'HR service report'));
 perform private.nte_event(n.id,case when p_outcome='external_ack' then 'Employee acknowledgment recorded by HR' else 'Service report recorded' end,
 jsonb_build_object('attemptId',p_command,'outcome',p_outcome,'actualAt',p_actual_at));
 if p_outcome='external_ack' then perform private.establish_nte_receipt(n,p_actual_at,actor,'External acknowledgment','Employee acknowledgment verified by HR');end if;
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
