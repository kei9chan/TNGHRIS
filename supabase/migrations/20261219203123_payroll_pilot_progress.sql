-- Read-only Gootopia overview. No employee, bank, amount, reference or document fields.
set local lock_timeout='3s';
create function private.payroll_pilot_progress(p_scope uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path=''
as $fn$
declare
  unit public.payroll_access_scopes;
  calendar jsonb; slot jsonb; periods jsonb:='[]'; n int:=0;
  first_net uuid; first_comparison_id uuid; second_comparison_id uuid;
  a public.payroll_approval_runs; net public.payroll_net_runs;
  cmp public.payroll_comparisons; proposal public.payroll_pilot_proposals;
  approved jsonb; item jsonb; evidence jsonb; setup jsonb; handover jsonb;
  linked boolean; prior_end date; fresh boolean; hr boolean; finance boolean;
  checked int; diffs int; unresolved int; votes int;
begin
  if auth.uid() is null or private.payroll_actor_id() is null or
     private.payroll_gross_permission(p_scope,'view') is not true or
     private.payroll_time_permission(p_scope,'view') is not true then
    raise exception 'Scoped payroll access required' using errcode='42501';
  end if;
  select * into unit from public.payroll_access_scopes where id=p_scope and kind='business_unit';
  if unit.name is distinct from 'Gootopia - SM MOA' or
     (select count(*) from public.payroll_access_scopes where kind='business_unit' and name=unit.name)<>1 then
    raise exception 'Pilot unavailable' using errcode='42501';
  end if;
  if p_month is null or p_month not between date '2000-01-01' and date '2100-12-01'
    or extract(day from p_month)<>1 then raise exception 'Choose a contribution month';end if;

  calendar:=public.get_normal_payroll_periods(p_scope,extract(year from p_month)::int);
  for slot in select value from jsonb_array_elements(calendar)
    where (value->>'releaseDate')::date>=p_month and (value->>'releaseDate')::date<p_month+interval '1 month'
    order by value->>'releaseDate'
  loop
    n:=n+1;
    if n>2 or private.payroll_pilot_dates((slot->>'from')::date,(slot->>'to')::date) is not true
      or (n=2 and prior_end+1<>(slot->>'from')::date) then raise exception 'Check the pilot calendar';end if;
    prior_end:=(slot->>'to')::date;
    item:=jsonb_build_object('from',slot->>'from','to',slot->>'to','releaseDate',slot->>'releaseDate','run',null);
    -- Never fall back to an earlier accepted revision if the latest is returned or inaccessible.
    select * into a from public.payroll_approval_runs r
      where r.scope_id=p_scope and r.net_run_id is not null and r.special_run_id is null
        and r.mode='shadow' and r.source_snapshot->>'kind'='regular'
        and r.source_snapshot->>'from'=slot->>'from' and r.source_snapshot->>'to'=slot->>'to'
      order by r.submitted_at desc,r.id desc limit 1;
    if a.id is not null then
      -- Recheck employee salary scope before returning even the approval count.
      approved:=private.payroll_approval_state(a.id);
      if approved->>'id' is distinct from a.id::text or approved->>'scopeId' is distinct from p_scope::text
        or approved->>'mode' is distinct from 'shadow' or approved->>'paid' is distinct from 'false'
        or approved#>>'{source,kind}' is distinct from 'regular' then
        raise exception 'Version unavailable' using errcode='42501';end if;
      select * into strict net from public.payroll_net_runs
        where id=a.net_run_id and scope_id=p_scope and date_from=(slot->>'from')::date and date_to=prior_end;
      if n=1 then first_net:=net.id;
      elsif first_net is not null then linked:=(net.source_snapshot#>>'{review,previousRunId}') is not distinct from first_net::text;
      end if;
      evidence:=null;
      select * into cmp from public.payroll_comparisons c where c.scope_id=p_scope and c.run_id=a.id
        order by c.created_at desc,c.id desc limit 1;
      if cmp.id is not null then
        fresh:=true;
        begin perform private.payroll_comparison_ready(cmp.id,false);
        exception when raise_exception then fresh:=false;end;
        select count(*),count(*) filter(where (x->>'difference')::numeric<>0),
          count(*) filter(where x->>'resolved' is distinct from 'true')
          into checked,diffs,unresolved from jsonb_array_elements(cmp.results) x;
        if checked=0 or checked is distinct from jsonb_array_length(cmp.source_rows)
          or exists(select from jsonb_array_elements(cmp.results) x where x->>'difference' is null)
          then raise exception 'Incomplete comparison';end if;
        select count(*) filter(where duty='hr')=1,count(*) filter(where duty='finance')=1
          into hr,finance from public.payroll_comparison_acceptances
          where comparison_id=cmp.id and actor_id<>cmp.created_by;
        if fresh and hr and finance then
          if n=1 then first_comparison_id:=cmp.id;else second_comparison_id:=cmp.id;end if;
        end if;
        evidence:=jsonb_build_object('ready',fresh,'lines',checked,'differences',diffs,'unresolved',unresolved,
          'hr',hr and fresh,'finance',finance and fresh);
      end if;
      item:=item||jsonb_build_object('run',jsonb_build_object(
        'version',approved#>'{source,version}','current',approved->'current','returned',approved->'returned',
        'step',approved->'step','comparison',evidence,
        'matches',coalesce(net.source_snapshot#>>'{review,cutoff}'=n::text and
          net.source_snapshot#>>'{review,contributionMonth}'=p_month::text and
          net.source_snapshot#>>'{review,payDate}'=slot->>'releaseDate',false)));
    end if;
    periods:=periods||jsonb_build_array(item);
  end loop;
  if n<>2 then raise exception 'Two configured cutoffs required';end if;

  select coalesce(jsonb_agg(q.code order by q.code),'[]') into setup from (
    select distinct on (code) code,owner_id from public.payroll_output_processes
      where scope_id=p_scope order by code,id desc
  ) q where private.workflow_user_has_role(q.owner_id,'Finance Staff') is true;
  select * into proposal from public.payroll_pilot_proposals where scope_id=p_scope
    and first_comparison=first_comparison_id and second_comparison=second_comparison_id
    order by created_at desc,id desc limit 1;
  if proposal.id is not null then
    fresh:=true;
    begin perform private.payroll_check_proposal(proposal.id);
    exception when raise_exception then fresh:=false;end;
    select count(distinct actor_id) into votes from public.payroll_pilot_decisions where proposal_id=proposal.id;
    handover:=jsonb_build_object('current',fresh,'votes',votes);
  end if;
  return jsonb_build_object('scope',p_scope,'month',p_month,'mode',unit.processing_mode,
    'today',(now() at time zone 'Asia/Manila')::date,'periods',periods,'linked',linked,
    'procedures',setup,'proposal',handover);
end $fn$;

create function public.get_payroll_pilot_progress(p_scope uuid,p_month date)
returns jsonb language sql stable security invoker set search_path=''
return private.payroll_pilot_progress(p_scope,p_month);
revoke all on function private.payroll_pilot_progress(uuid,date),public.get_payroll_pilot_progress(uuid,date)
  from public,anon,authenticated;
grant execute on function private.payroll_pilot_progress(uuid,date),public.get_payroll_pilot_progress(uuid,date)
  to authenticated;
