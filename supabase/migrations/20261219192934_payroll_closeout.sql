-- Gootopia pilot. A single read snapshot keeps evidence, receipts and
-- employee portal visibility consistent. No new payroll mutation or grants on tables.
set local lock_timeout='3s';
create function private.payroll_closeout(p_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $body$
declare
  r public.payroll_approval_runs;
  unit public.payroll_access_scopes;
  w jsonb; a jsonb; slips jsonb; receipt jsonb;
  evidence boolean:=false; adjustment boolean:=false;
begin
  if auth.uid() is null or private.payroll_actor_id() is null then
    raise exception 'Payroll access required' using errcode='42501';
  end if;
  select * into r from public.payroll_approval_runs where id=p_run_id;
  if r.id is null or r.net_run_id is null or r.special_run_id is not null or
    r.source_snapshot->>'kind' is distinct from 'regular' or
    private.payroll_gross_permission(r.scope_id,'view') is not true then
    raise exception 'Version unavailable' using errcode='42501';
  end if;
  select * into unit from public.payroll_access_scopes where id=r.scope_id and kind='business_unit';
  if unit.name is distinct from 'Gootopia - SM MOA' or
    (select count(*) from public.payroll_access_scopes where kind='business_unit' and name=unit.name)<>1 then
    raise exception 'Version unavailable' using errcode='42501';
  end if;

  -- Existing reader also enforces every employee's current salary access.
  w:=public.get_payroll_payment_workspace(p_run_id);
  a:=w->'approval';
  if a->>'id' is distinct from r.id::text or a->>'scopeId' is distinct from unit.id::text
    or a->>'step' is distinct from '6' or a->>'returned' is distinct from 'false'
    or a->>'mode' is distinct from r.mode or a#>>'{source,kind}' is distinct from 'regular' then
    raise exception 'Final approval required' using errcode='42501';
  end if;
  -- Reuse the outcome policy, which may allow an existing transfer to be
  -- accounted for when further scheduling is blocked.
  if w->>'canRecordOutcome'='true' and r.mode='live' then
    begin
      perform private.payroll_payment_authority(r.id,false);
      evidence:=true;
    exception when raise_exception or insufficient_privilege then evidence:=false;
    end;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('employeeId',s.employee_id,
    'visible',private.confirmed_slip_visible(s.id),'issuedAt',s.released_at)
    order by s.employee_id),'[]'::jsonb) into slips
    from public.payroll_released_payslips s
    where s.run_id=r.id and exists(select 1 from jsonb_array_elements(a#>'{source,employees}') e
      where e->>'employeeId'=s.employee_id::text);
  select jsonb_build_object('paidOn',d.paid_on,'amount',d.amount::text,'recordedAt',d.recorded_at)
    into receipt from public.payroll_disbursements d where d.run_id=r.id and d.scope_id=unit.id;
  select exists(select 1 from public.payroll_loan_postings l
    join public.payroll_disbursements d on d.id=l.disbursement_id
    join public.payroll_loan_posting_adjustments j on j.posting_id=l.id
    where d.run_id=r.id group by l.id having sum(j.amount)<>0) into adjustment;
  return jsonb_build_object(
    'id',r.id,'scopeId',unit.id,'name',unit.name,'mode',r.mode,'unitMode',unit.processing_mode,
    'current',a->'current','step',a->'step','returned',a->'returned','version',a#>'{source,version}',
    'from',a#>>'{source,from}','to',a#>>'{source,to}','payDate',a#>>'{source,payDate}',
    'batch',case when w#>>'{batch,id}' is null then null else jsonb_build_object(
      'id',w#>>'{batch,id}','reference',w#>>'{batch,reference}','closed',w#>'{batch,closed}') end,
    'rows',w->'rows','totals',w->'totals','attempts',(
      select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','employee_id',x->>'employee_id',
        'amount',x->>'amount','reference',x->>'reference','scheduled_on',x->>'scheduled_on',
        'reissue_of',x->>'reissue_of','bankChanged',x->'bankChanged','status',x->>'status',
        'lastEvent',x->'lastEvent','events',(select coalesce(jsonb_agg(jsonb_build_object(
          'id',e->'id','status',e->>'status','occurred_on',e->>'occurred_on','reference',e->>'reference',
          'reason',e->>'reason') order by (e->>'id')::bigint),'[]'::jsonb) from jsonb_array_elements(x->'events') e))
        order by x->>'id'),'[]'::jsonb) from jsonb_array_elements(w->'attempts') x),
    'canRelease',coalesce(w->>'canRelease'='true' and r.mode='live',false),
    'canRecordOutcome',evidence,'blockedReason',w->>'blockedReason','receipt',receipt,
    'loanPending',adjustment,'slips',slips);
end $body$;

create function public.get_payroll_closeout(p_run_id uuid)
returns jsonb language sql stable security invoker set search_path=''
return private.payroll_closeout(p_run_id);
revoke all on function private.payroll_closeout(uuid), public.get_payroll_closeout(uuid)
  from public,anon,authenticated;
grant execute on function private.payroll_closeout(uuid), public.get_payroll_closeout(uuid)
  to authenticated;
