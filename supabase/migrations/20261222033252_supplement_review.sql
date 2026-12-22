-- A separate review of signed transfers. No change to approvals, debt records or payroll.
create table private.supplement_assignments(
 original_id uuid primary key references private.loan_acknowledgments(id),
 initial_revision uuid not null unique references private.company_supplements(id),
 assignee uuid not null references public.hris_users(id),
 priority integer not null check (priority>0),
 assigned_at timestamptz not null default clock_timestamp()
);
create table private.supplement_decisions(
 id uuid primary key default gen_random_uuid(),
 original_id uuid not null references private.supplement_assignments(original_id),
 supplement_id uuid not null references private.company_supplements(id),
 step integer not null check(step>0),
 action text not null check(action in ('changes','verified','issued','withdrawn','disputed','signed')),
 actor uuid not null references public.hris_users(id),
 recorded_at timestamptz not null default clock_timestamp(),
 note text check(length(note)<=1800),
 packet jsonb,
 signature text,
 signer text,
 unique(original_id,step),
 check ((action in ('issued','signed'))=(signature is not null and signer is not null)),
 check ((action in ('verified','issued','signed'))=(packet is not null))
);
create unique index one_signed_correction on private.supplement_decisions(original_id) where action='signed';
create unique index one_issue_per_revision on private.supplement_decisions(supplement_id) where action='issued';
alter table private.supplement_assignments enable row level security;
alter table private.supplement_decisions enable row level security;
revoke all on private.supplement_assignments,private.supplement_decisions from public,anon,authenticated;
create policy internal_only on private.supplement_assignments for all using(false) with check(false);
create policy internal_only on private.supplement_decisions for all using(false) with check(false);
create trigger keep_assignment before update or delete on private.supplement_assignments for each row execute function private.keep_supplement();
create trigger keep_decision before update or delete on private.supplement_decisions for each row execute function private.keep_supplement();

-- Build the complete statement on the server from the saved revision. Review amounts in
-- exact centavos. A reviewer cannot supply a different schedule to the signing endpoint.
create function private.supplement_statement(s private.company_supplements, a private.loan_acknowledgments,
 d public.payroll_debts, borrower text) returns jsonb language plpgsql stable set search_path='' set timezone='UTC' as $$
declare
 f jsonb:=s.fields; k text; n integer; start_day date; as_of date; released date;
 today date:=(now() at time zone 'Asia/Manila')::date;
 principal numeric; paid numeric; balance numeric; regular numeric; last_payment numeric; day_due date;
 dates jsonb:='[]'; output jsonb;
begin
 if nullif(btrim(f->>'pending'),'') is not null then raise exception 'Resolve the open questions and save a reconciled revision first.';end if;
 foreach k in array array['employer','creditor','original','paid','opening','installment','cutoffs','balance_as_of',
     'issued','first_date','method','release','ledger','agreement','reason','evidence'] loop
   if nullif(btrim(f->>k),'') is null then raise exception 'Complete the terms, release evidence and ledger first.';end if;
 end loop;
 if f->>'employer' not in ('ATHOUSANDCONCEPTS INC.','BAKEBEPH INC.') or
    f->>'creditor' not in ('ATHOUSANDCONCEPTS INC.','BAKEBEPH INC.') then raise exception 'Confirm both registered names.';end if;
 foreach k in array array['original','paid','opening','installment'] loop
  if (f->>k) !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then raise exception 'Use amounts to two decimal places.';end if;
 end loop;
 foreach k in array array['issued','balance_as_of','first_date'] loop
  if (f->>k) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Check the dates.';end if;
 end loop;
 released:=(f->>'issued')::date; as_of:=(f->>'balance_as_of')::date; start_day:=(f->>'first_date')::date;
 if released>as_of or as_of>today or start_day<=as_of or start_day<today or extract(day from start_day) not in (5,20)
    or (f->>'cutoffs') !~ '^[1-9][0-9]{0,2}$' then raise exception 'Check the release, balance date and next unpaid date.';end if;
 principal:=(f->>'original')::numeric;paid:=(f->>'paid')::numeric;balance:=(f->>'opening')::numeric;
 n:=(f->>'cutoffs')::integer;regular:=(f->>'installment')::numeric;last_payment:=balance-regular*(n-1);
 if principal<=0 or principal-paid<>balance or balance<=0 or regular<=0 or n>360 or last_payment<=0
     or abs(last_payment-regular)>n*0.01 then raise exception 'Principal, credits, balance and installments do not reconcile.';end if;
 day_due:=start_day;
 for i in 1..n loop
   dates:=dates||jsonb_build_array(jsonb_build_object('date',day_due,'amount',case when i=n then last_payment else regular end));
   day_due:=case when extract(day from day_due)=5 then day_due+15 else (date_trunc('month',day_due)+interval '1 month')::date+4 end;
 end loop;
 output:=jsonb_build_object('employee',borrower,'reference',d.record_number,'revision',s.revision,'original',a.id,
    'version',a.version,'signedAt',a.responded_at,'basis',s.basis,'schedule',dates,
    'employer',f->>'employer','creditor',f->>'creditor',
    'employerSec',case f->>'employer' when 'ATHOUSANDCONCEPTS INC.' then 'CS201736039' else 'CS202000965' end,
    'creditorSec',case f->>'creditor' when 'ATHOUSANDCONCEPTS INC.' then 'CS201736039' else 'CS202000965' end,
    'principal',principal,'paid',paid,'balance',balance,'asOf',as_of,'released',released,'method',f->>'method',
    'release',f->>'release','ledger',f->>'ledger','agreement',f->>'agreement','reason',f->>'reason',
    'consent','I confirm the corrected terms and balance shown here, including the listed credits and repayment dates. This supplements my earlier acknowledgment of an existing loan. No new funds are released. This signature does not authorize wage deductions or any offset against final pay.',
    'issuerConsent','I am authorized to sign for the named lender. I confirm the corrections and the referenced repayment agreement. The original remains on file.');
 return output||jsonb_build_object('digest',encode(sha256(convert_to(output::text,'UTF8')),'hex'));
end $$;
revoke all on function private.supplement_statement(private.company_supplements,private.loan_acknowledgments,public.payroll_debts,text) from public,anon,authenticated;

create function private.supplement_queue() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('original',a.id,'priority',q.priority,'reviewer',h.full_name,
   'status',case when e.action='signed' then 'signed'
                 when e.supplement_id=s.id then e.action else 'pending' end) order by q.priority,q.assigned_at),'[]')
 from private.supplement_assignments q join private.loan_acknowledgments a on q.original_id=a.id
 join public.payroll_debts d on d.id=a.debt_id join public.hris_users h on h.id=q.assignee
 join lateral (select * from private.company_supplements where original_id=a.id order by revision desc limit 1) s on true
 left join lateral (select action,supplement_id from private.supplement_decisions where original_id=a.id order by step desc limit 1) e on true
 where public.current_hris_user_id() is not null and public.current_hris_user_id()<>d.employee_id and private.loan_can_view(d.scope_id)
 and exists(select 1 from public.payroll_access_scopes x join public.hris_users u on u.business_unit_id=x.business_unit_id
    where x.id=d.scope_id and u.id=d.employee_id)
$$;
revoke all on function private.supplement_queue() from public,anon;
grant execute on function private.supplement_queue() to authenticated;
create function public.supplement_queue() returns jsonb language sql security invoker set search_path=''
 return private.supplement_queue();
revoke all on function public.supplement_queue() from public,anon;
grant execute on function public.supplement_queue() to authenticated;

create function private.supplement_review(p_original uuid,p_action text,p_expected jsonb,p_input jsonb)
 returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 actor_id uuid:=public.current_hris_user_id(); q private.supplement_assignments;
 d public.payroll_debts; a private.loan_acknowledgments; s private.company_supplements;
 last_event private.supplement_decisions; issue private.supplement_decisions;
 borrower_name text; mine boolean; finance boolean; hr boolean; stale boolean; eligible boolean;
 state text; current_key jsonb; report jsonb; doc jsonb; blocker text;
 next_id uuid; dest uuid; link text; msg text; note_text text; sig text; who text; bytes bytea;
begin
 if actor_id is null or p_action is null or p_action not in ('read','changes','verified','issued','withdrawn','disputed','signed')
    or not exists(select 1 from public.hris_users where id=actor_id and lower(status)='active') then
    raise exception 'Sign in with an active account.';end if;
 select * into q from private.supplement_assignments where original_id=p_original;
 if not found and p_action='read' then return null;end if;
 select * into a from private.loan_acknowledgments where id=q.original_id;
 select * into d from public.payroll_debts where id=a.debt_id;
 if d.id is null or a.employee_id is distinct from d.employee_id or a.state is distinct from 'Acknowledged'
    or nullif(a.signature,'') is null or d.debt_source is distinct from 'Company Loan'
    or d.debt_kind not in ('existing_loan','previous_debt') then raise exception 'Review unavailable.';end if;
 mine:=actor_id=d.employee_id;
 if not mine and not coalesce(private.loan_can_view(d.scope_id),false) then raise exception 'Review unavailable.';end if;
 if p_action<>'read' then
    -- Use the same lock as draft saves. Reject stale forms even across browser tabs.
    perform 1 from public.payroll_debts where id=d.id for update;
    select * into d from public.payroll_debts where id=a.debt_id;
    select * into a from private.loan_acknowledgments where id=p_original;
    if d.employee_id is distinct from a.employee_id or mine is distinct from (actor_id=d.employee_id)
      or a.state is distinct from 'Acknowledged' or d.debt_source is distinct from 'Company Loan' then
      raise exception 'Review changed. Refresh first.';end if;
 end if;
 select u.full_name into borrower_name from public.hris_users u join public.payroll_access_scopes x
 on x.business_unit_id=u.business_unit_id where x.id=d.scope_id and x.kind='business_unit'
 and u.id=d.employee_id and lower(u.status)='active' and u.auth_user_id is not null;
 if borrower_name is null then raise exception 'Check employee account and unit before proceeding.';end if;
 select * into s from private.company_supplements where debt_id=d.id order by revision desc limit 1;
 if s.original_id is distinct from a.id then raise exception 'Original changed. Check the signed version.';end if;
 select * into last_event from private.supplement_decisions where original_id=a.id order by step desc limit 1;
 state:=case when last_event.action='signed' then 'signed' when last_event.supplement_id=s.id then last_event.action else 'pending' end;
 if mine and state not in ('issued','signed','disputed') then
    if p_action='read' then return null;end if;
    raise exception 'No supplement has been issued to this account.';
 end if;
 stale:=s.basis is distinct from private.supplement_basis(d,a) or d.status not in ('Draft','Returned for correction')
   or a.version is distinct from (select max(version) from private.loan_acknowledgments where debt_id=d.id)
   or exists(select 1 from private.loan_signed_parties where acknowledgment_id=a.id);
 eligible:=not stale and q.assignee is not distinct from private.loan_role(d.scope_id,'finance')
   and q.assignee<>d.employee_id and exists(select 1 from public.hris_users where id=q.assignee and lower(status)='active'
      and auth_user_id is not null and private.workflow_user_has_role(id,'Finance Staff'));
 finance:=coalesce(not mine and q.assignee=actor_id and private.loan_is_role(d.scope_id,'finance'),false);
 hr:=coalesce(not mine and actor_id<>q.assignee and private.loan_is_role(d.scope_id,'hr'),false);
 current_key:=jsonb_build_object('revision',s.revision,'basis',s.basis,'step',coalesce(last_event.step,0),'draft',s.id);
 if eligible and state in ('pending','verified','issued') then
   begin
     doc:=private.supplement_statement(s,a,d,borrower_name);
   exception when others then
     blocker:=case when sqlstate='P0001' then sqlerrm else 'Recheck the dates and amounts.' end;
   end;
   if state in ('verified','issued') and doc is distinct from last_event.packet then
     blocker:='The reviewed statement changed. Request a new review.';doc:=null;
   end if;
 elsif not eligible then blocker:='Check the source documents, signed version, account and current routing.';
 end if;
 if p_action='read' then
   if state in ('issued','signed','disputed') then
     select * into issue from private.supplement_decisions where original_id=a.id and action='issued'
        and supplement_id=last_event.supplement_id order by step desc limit 1;
   end if;
   report:=jsonb_build_object('status',state,'key',current_key,'blocked',blocker,
     'at',last_event.recorded_at,'mine',mine,'packet',case when issue.id is not null then issue.packet when mine then null else doc end,
     'issuer',issue.signer,'issuerSignature',issue.signature,'issuedAt',issue.recorded_at,
     'borrower',case when state='signed' then last_event.signer end,
     'borrowerSignature',case when state='signed' then last_event.signature end,
     'canSign',mine and state='issued' and eligible and doc is not null);
   if mine then return report;end if;
   return report||jsonb_build_object('finance',finance,'hr',hr,'priority',q.priority,'assignedAt',q.assigned_at,
     'reviewer',(select full_name from public.hris_users where id=q.assignee),
     'events',coalesce((select jsonb_agg(jsonb_build_object('action',e.action,'name',u.full_name,'time',e.recorded_at,
       'note',e.note,'revision',v.revision) order by e.step desc)
       from private.supplement_decisions e join private.company_supplements v on v.id=e.supplement_id
       join public.hris_users u on u.id=e.actor where e.original_id=a.id),'[]'));
 end if;

 if current_key is distinct from p_expected or jsonb_typeof(p_input) is distinct from 'object' then
    raise exception 'This review changed. Refresh before continuing.';end if;
 if not eligible and p_action not in ('withdrawn','disputed','changes') then raise exception 'Review is stale. No action taken.';end if;
 if not ( (p_action='verified' and finance and state='pending')
       or (p_action='changes' and ((finance and state in ('pending','verified')) or (hr and state='verified')))
       or (p_action='issued' and hr and state='verified' and last_event.actor=q.assignee)
       or (p_action='withdrawn' and hr and state='issued')
       or (p_action in ('signed','disputed') and mine and state='issued') ) then
    raise exception 'This action is unavailable to this account or review stage.';end if;
 if p_action in ('verified','issued','signed') and (doc is null or doc->>'digest' is distinct from p_input->>'digest'
     or p_input->'confirmed' is distinct from 'true'::jsonb) then
   raise exception 'Check the exact statement and confirm it before proceeding.';end if;
 if p_action in ('verified','changes','withdrawn','disputed') then
   note_text:=btrim(p_input->>'note');
   if coalesce(length(note_text),0) not between 8 and 1800 or jsonb_typeof(p_input->'note') is distinct from 'string' then
     raise exception 'Enter supporting references or the reason for review.';end if;
 end if;
 if p_action='verified' and (p_input->'ledgerChecked' is distinct from 'true'::jsonb
      or p_input->'termsChecked' is distinct from 'true'::jsonb or p_input->'releaseChecked' is distinct from 'true'::jsonb
      or coalesce(p_input->>'balance','') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
      or (p_input->>'balance')::numeric is distinct from (doc->>'balance')::numeric) then
    raise exception 'Independently confirm the creditor, release, terms, credits and outstanding amount.';end if;
 if p_action in ('issued','signed') then
    sig:=p_input->>'signature'; who:=btrim(p_input->>'name');
    if coalesce(length(who),0) not between 3 and 180 or coalesce(length(sig),0) not between 150 and 400000
      or sig !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or sig=a.signature
      or exists(select 1 from private.supplement_decisions where original_id=a.id and signature=sig) then
      raise exception 'Enter a full name and draw a fresh signature.';end if;
    bytes:=decode(split_part(sig,',',2),'base64');
    if octet_length(bytes)<100 or encode(substring(bytes from 1 for 8),'hex')<>'89504e470d0a1a0a' then
      raise exception 'Invalid signature image.';end if;
 end if;
 insert into private.supplement_decisions(original_id,supplement_id,step,action,actor,note,packet,signature,signer)
 values(a.id,s.id,coalesce(last_event.step,0)+1,p_action,actor_id,note_text,
    case when p_action in ('verified','issued','signed') then doc end,sig,who) returning id into next_id;

 link:='/payroll/loans#supplement-'||a.id;
 if p_action='issued' then
   dest:=d.employee_id;link:='/loan-acknowledgments/'||a.id||'#supplement';
   msg:='A separate supplement is ready. Review the evidence and schedule in HRIS. You may report a discrepancy before deciding whether to sign.';
 elsif p_action='verified' then
   dest:=private.loan_role(d.scope_id,'hr');msg:='Finance verified a revision. Review the evidence and signing authority before release.';
 elsif p_action='disputed' then
   dest:=q.assignee;msg:='An employee reported a discrepancy. Review the supplement and reconcile it before any new release.';
 elsif p_action='changes' then
   dest:=case when finance then private.loan_role(d.scope_id,'hr') else q.assignee end;
   msg:='A correction needs follow-up. Check the review notes in HRIS and save a revised draft.';
 elsif p_action='signed' then
   dest:=private.loan_role(d.scope_id,'hr');msg:='A separate supplement was signed. Payroll remains unchanged.';
 end if;
 if msg is not null then
   if dest is null or (dest=d.employee_id and p_action<>'issued') then raise exception 'Check routing before proceeding.';end if;
   insert into public.notifications(user_id,type,title,message,link,dedupe_key)
     values(dest::text,'GENERAL','Loan supplement review',msg,link,'supplement-decision:'||next_id);
 end if;
 return jsonb_build_object('id',next_id,'status',p_action);
end $$;

revoke all on function private.supplement_review(uuid,text,jsonb,jsonb) from public,anon;
grant execute on function private.supplement_review(uuid,text,jsonb,jsonb) to authenticated;
create function public.get_supplement_review(p_original uuid) returns jsonb language sql security invoker set search_path=''
 return private.supplement_review(p_original,'read',null,null);
create function public.act_on_supplement_review(p_original uuid,p_action text,p_expected jsonb,p_input jsonb)
 returns jsonb language sql security invoker set search_path=''
 return private.supplement_review(p_original,p_action,p_expected,p_input);
revoke all on function public.get_supplement_review(uuid),public.act_on_supplement_review(uuid,text,jsonb,jsonb) from public,anon;
grant execute on function public.get_supplement_review(uuid),public.act_on_supplement_review(uuid,text,jsonb,jsonb) to authenticated;

-- While a specific version is out for signature, recall it before revising. A signed
-- supplement and its basis remain immutable. This trigger applies only to internal drafts.
create function private.protect_issued_supplement() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (select action from private.supplement_decisions where original_id=new.original_id order by step desc limit 1)
    in ('issued','signed') then
   raise exception 'This supplement has already been issued or signed. Reopen its history.';
 end if;
 return new;
end $$;
revoke all on function private.protect_issued_supplement() from public,anon,authenticated;
create trigger preserve_issued before insert on private.company_supplements for each row execute function private.protect_issued_supplement();
