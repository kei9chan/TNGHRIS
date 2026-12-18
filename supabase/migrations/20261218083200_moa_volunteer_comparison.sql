-- Gootopia MOA shadow comparison. Read only for the whole request, including
-- expiry checks. No copies of the pilot, attendance or payroll data persist.
-- Work dates are Manila dates. Anchor the capture window to the first attempt,
-- so a retry or a confirmation just after midnight cannot move the shift.
create function moa_trial.test_days(src jsonb, punches jsonb)
returns table(work_date date, shift_start timestamptz, shift_end timestamptz,
              first_in timestamptz, first_out timestamptz, test_in timestamptz, test_out timestamptz,
              duplicate boolean, schedule_issue text)
language sql stable security invoker set search_path='' as $$
 with days as (
   select (d->>'date')::date as day, d->>'status' status from jsonb_array_elements(src->'scheduleDays') d
 ), shifts as (
   select day, case when s->>'flexible'='true' then flex.first_punch
       else (day+(s->>'start')::time) at time zone 'Asia/Manila' end ss,
     case when s->>'flexible'='true' then flex.first_punch+make_interval(mins=>(s->>'paidMinutes')::int+60)
       else (day+coalesce((s->>'endDayOffset')::int,0)+(s->>'end')::time) at time zone 'Asia/Manila' end se
   from days join jsonb_array_elements(src->'shifts') s on s->>'date'=day::text
   left join lateral (
     select min((e->>'timestamp')::timestamptz) first_punch from jsonb_array_elements(src->'events') e
     where e->>'type'='CLOCK_IN' and ((e->>'timestamp')::timestamptz at time zone 'Asia/Manila')::date=day
   ) flex on s->>'flexible'='true'
   where status='published' and s->>'published'='true' and s->>'kind'='work'
 ), timed as (
   select day,min(ss) ss,max(se) se,count(*) n from shifts where ss<se group by day
 ), windows as materialized (
   -- Same four-hour lead and eight-hour tail as the attendance interpreter.
   select t.*,least(ss,ot.beg)-interval '4 hours' lo,greatest(se,ot.fin)+interval '8 hours' hi
   from timed t left join lateral (
     select min((day+(o->>'start')::time) at time zone 'Asia/Manila') beg,
       max((day+((o->>'end')::time<(o->>'start')::time)::int+(o->>'end')::time) at time zone 'Asia/Manila') fin
     from jsonb_array_elements(src->'ot') o where o->>'date'=day::text and o->>'status'='Approved'
       and o->>'start' is not null and o->>'end' is not null
   ) ot on true
 ), matched as (
   select p.*, coalesce(m.day,(p.started at time zone 'Asia/Manila')::date) d,m.matches,m.hi
   from jsonb_to_recordset(punches) p(action text,started timestamptz,confirmed timestamptz)
   left join lateral (
     select w.*,count(*) over () matches from windows w where p.started between lo and hi
     order by abs(extract(epoch from (p.started-case when p.action='in' then ss else se end))), w.day limit 1
   ) m on true
 ), grouped as (
   select d,count(*) filter(where action='in') ni,count(*) filter(where action='out') no,
     min(started) filter(where action='in') fi,min(started) filter(where action='out') fo,
     min(confirmed) filter(where action='in') ti,min(confirmed) filter(where action='out') tout,
     bool_or(matches>1) ambiguous,bool_or(matches is null or confirmed>hi) outside_window
   from matched group by d
 )
 select d,ss,se,case when ni=1 then fi end,case when no=1 then fo end,
   case when ni=1 then ti end,case when no=1 then tout end,ni>1 or no>1,
   case when days.status='unpublished' then 'Unpublished shift'
     when ss is null then 'No timed shift'
     when ambiguous then 'Overlapping shift windows'
     when n>1 then 'Split shift needs review'
     when outside_window then 'Outside published shift window' end
 from grouped left join days on days.day=d left join windows on windows.day=d
$$;
revoke all on function moa_trial.test_days(jsonb,jsonb) from public,anon,authenticated;

create function moa_trial.compare() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  bu constant uuid:='defed16d-7e65-4570-b9f2-183955d143aa';
  stamp timestamptz:=statement_timestamp(); expires timestamptz; scope_id uuid;
  tests jsonb; snapshot jsonb; src jsonb; alt jsonb; result jsonb:='[]'; start_day date; end_day date;
  person record; day record; official jsonb; trial jsonb; events jsonb; ev jsonb;
  issue text[]; state text; prev_time timestamptz; instant timestamptz; bad_break boolean;
  oi timestamptz; oo timestamptz; ni integer; no integer; sources text[]; imported boolean;
  break_m numeric; work_m numeric; test_m numeric;
begin
  if public.current_hris_user_id() is null or private.attendance_bu_admin(bu) is not true
     or (public.has_active_role('HR Manager') or public.has_active_role('HR Staff')) is not true then
    raise exception 'Scoped MOA HR access required' using errcode='42501';
  end if;
  select id into scope_id from public.payroll_access_scopes where kind='business_unit' and business_unit_id=bu;
  if scope_id is null or private.payroll_time_permission(scope_id,'view') is not true then
    raise exception 'MOA Timekeeping view access required' using errcode='42501';
  end if;

  select least(w.until_at,d.valid_until) into expires from moa_trial.window w
    join punch_station.moa_pilot d on d.singleton=w.singleton and d.device_hash=w.device_hash
    where w.opened_at<=stamp and w.until_at>stamp and d.valid_until>stamp;
  if expires is not null then
    select jsonb_agg(jsonb_build_object('employee',u.id,'name',u.full_name,'code',u.employee_id,
             'action',a.action,'started',a.started,'confirmed',a.confirmed)),
           (min(a.started) at time zone 'Asia/Manila')::date-1,
           (max(a.confirmed) at time zone 'Asia/Manila')::date+1
    into tests,start_day,end_day
    from moa_trial.window w join moa_trial.members m using(singleton)
    join public.hris_users u on u.id=m.employee join moa_trial.attempts a on a.member=m.id
    where m.consent_at<=m.activated and moa_trial.eligible(u) and public.can_access_hris_user(u.id)
      and a.action in ('in','out') and a.closed and a.started>=greatest(w.opened_at,m.activated)
      and a.confirmed between a.started and stamp and a.confirmed<a.deadline;
  end if;
  if tests is null then return jsonb_build_object('asOf',stamp,'until',expires,'rows',result);end if;
  if end_day-start_day>16 then raise exception 'Check the MOA pilot dates';end if;

  -- Use the existing time-only source assembler once for the bounded dates.
  -- It gives the latest corrected sessions and authoritative imports, including
  -- a selected import with zero punches. Never invoke package, pay or write APIs.
  snapshot:=private.payroll_time_sources(scope_id,start_day,end_day);
  for person in
    select t->>'employee' emp,t->>'name' name,t->>'code' code,jsonb_agg(t) punches
    from jsonb_array_elements(tests) t group by 1,2,3
  loop
    -- Restrict the interpreter to this volunteer. Preserve the unchanged
    -- calendar/rules and any approved break decisions for this time snapshot.
    select jsonb_object_agg(k,case when k=any(array['employees','events','shifts','scheduleDays',
        'schedulePublications','clockRequirements','actualAttendanceDays','leave','ot','wfh',
        'employeeRules','officialBusiness','approvedOriginalShifts']) then
      coalesce((select jsonb_agg(x) from jsonb_array_elements(v) x
        where case k when 'employees' then x->>'id' when 'employeeRules' then x->>'employee_id'
          else x->>'employeeId' end=person.emp),'[]') else v end)
    into src from jsonb_each(snapshot) s(k,v);

    for day in select * from moa_trial.test_days(src,person.punches) loop
      issue:=array_remove(array[day.schedule_issue],null);
      trial:=null; test_m:=null; work_m:=null; break_m:=null;
      if day.duplicate then issue:=array_append(issue,'Duplicate test punches');
      else
        if day.test_in is null then issue:=array_append(issue,'Missing test clock-in');end if;
        if day.test_out is null then issue:=array_append(issue,'Missing test clock-out');end if;
      end if;

      -- Start with the interpreter's selected events. Its broad fallback
      -- windows may also include a neighbouring workday. Don't show an event
      -- tied to a different session date or infer overnight without a shift.
      official:=private.interpret_payroll_time(src,day.work_date,day.work_date)#>'{rows,0}';
      select exists(select 1 from jsonb_array_elements(src->'actualAttendanceDays') x
        where x->>'date'=day.work_date::text) into imported;
      with selected as (
        select x, (x->>'timestamp')::timestamptz ts, x->>'type' kind,
          case when x->>'source'='Import' then 'Import'
            when x->>'source'='Manual' or exists(select 1 from public.attendance_clock_adjustments c
              where c.session_id=(x->>'clockSessionId')::uuid) then 'Corrected' else 'HRIS' end origin
        from jsonb_array_elements(src->'events') x
        left join public.attendance_clock_sessions s on s.id=(x->>'clockSessionId')::uuid and s.employee_id=person.emp::uuid
        where official->'eventIds' ? (x->>'id')
          and coalesce((x->>'importWorkDate')::date,s.work_date,
            case when day.shift_start is null then ((x->>'timestamp')::timestamptz at time zone 'Asia/Manila')::date
              else day.work_date end)=day.work_date
      )
      select coalesce(jsonb_agg(x order by ts,x->>'id'),'[]'),array_agg(distinct origin),
        count(*) filter(where kind='CLOCK_IN'),count(*) filter(where kind='CLOCK_OUT'),
        min(ts) filter(where kind='CLOCK_IN'),max(ts) filter(where kind='CLOCK_OUT')
      into events,sources,ni,no,oi,oo from selected;
      if jsonb_array_length(events)<>jsonb_array_length(official->'eventIds')
        and not ('Overlapping shift windows'=any(issue)) then
        issue:=array_append(issue,'Overlapping shift windows');
      end if;
      if ni=0 then issue:=array_append(issue,'Missing official clock-in');end if;
      if no=0 then issue:=array_append(issue,'Missing official clock-out');end if;
      if ni>1 or no>1 then issue:=array_append(issue,'Multiple official punches');end if;
      if oi>=oo or day.test_in>=day.test_out then issue:=array_append(issue,'Punch order needs review');end if;

      -- Keep every recorded break. The official state machine rejects orphan,
      -- repeated or missing break edges. Never fabricate a standard lunch.
      if ni=1 and no=1 and oi<oo and jsonb_array_length(events)=jsonb_array_length(official->'eventIds') then
        state:='not_started'; prev_time:=null; bad_break:=false;
        begin
          for ev in select value from jsonb_array_elements(events) loop
            instant:=(ev->>'timestamp')::timestamptz;
            state:=private.attendance_next_state(state,ev->>'type');
            if instant<=prev_time then bad_break:=true;end if;
            prev_time:=instant;
          end loop;
        exception when serialization_failure then bad_break:=true;
        end;
        if bad_break or state<>'completed' then issue:=array_append(issue,'Break sequence needs review');
        else
          break_m:=(official->>'breakMinutes')::numeric;
          work_m:=(official->>'actualMinutes')::numeric;
          if exists(select 1 from jsonb_array_elements(events) b where b->>'type' in ('START_BREAK','END_BREAK')
            and ((b->>'timestamp')::timestamptz<=day.test_in or (b->>'timestamp')::timestamptz>=day.test_out))
          then issue:=array_append(issue,'Break sequence needs review');end if;
        end if;
      end if;

      if cardinality(issue)=0 and official->>'requiresClock'='true' and official->>'scheduleState'='Work' then
        -- Change the two end points only, in memory. Do not transfer a review
        -- decision tied to the original punch fingerprint to a changed snapshot.
        select jsonb_agg(case when official->'eventIds' ? (x->>'id') and x->>'type' in ('CLOCK_IN','CLOCK_OUT')
          then x||jsonb_build_object('timestamp',case x->>'type' when 'CLOCK_IN' then day.test_in else day.test_out end)
          else x end) into alt from jsonb_array_elements(src->'events') x;
        alt:=src||jsonb_build_object('events',alt);
        if oi<>day.test_in or oo<>day.test_out then alt:=alt-'approvedRecordedBreaks'-'approvedOriginalShifts';end if;
        trial:=private.interpret_payroll_time(alt,day.work_date,day.work_date)#>'{rows,0}';
        if trial->'eventIds' is distinct from official->'eventIds' or trial->'breakMinutes' is distinct from official->'breakMinutes'
          then trial:=null;
        else test_m:=(trial->>'actualMinutes')::numeric;end if;
      end if;
      if official->>'ready' is distinct from 'true' or (trial is not null and trial->>'ready' is distinct from 'true')
        or (cardinality(issue)=0 and trial is null) then issue:=array_append(issue,'Payroll inputs need review');end if;
      result:=result||jsonb_build_array(jsonb_build_object(
        'name',person.name,'code',person.code,'workDate',day.work_date,'shiftStart',day.shift_start,'shiftEnd',day.shift_end,
        'firstIn',day.first_in,'firstOut',day.first_out,'testIn',day.test_in,'testOut',day.test_out,
        'officialIn',case when ni=1 then oi end,'officialOut',case when no=1 then oo end,
        'source',case when cardinality(sources)>1 then 'Mixed' when imported then 'Import' else coalesce(sources[1],'Missing') end,
        'breakMinutes',break_m,'officialMinutes',work_m,'testMinutes',test_m,
        'officialRegularMinutes',case when work_m is not null then official->'regularMinutes' end,
        'officialLateMinutes',case when work_m is not null then official->'lateMinutes' end,
        'officialUndertimeMinutes',case when work_m is not null then official->'undertimeMinutes' end,
        'testRegularMinutes',trial->'regularMinutes','testLateMinutes',trial->'lateMinutes',
        'testUndertimeMinutes',trial->'undertimeMinutes','issues',issue));
    end loop;
  end loop;
  if expires<=clock_timestamp() then result:='[]';expires:=null;end if;
  return jsonb_build_object('asOf',stamp,'until',expires,'rows',
    (select coalesce(jsonb_agg(x order by x->>'workDate' desc,x->>'name'),'[]') from jsonb_array_elements(result) x));
end $$;

create function public.moa_volunteer_comparison() returns jsonb
language sql stable security invoker set search_path='' begin atomic select moa_trial.compare();end;
revoke all on function moa_trial.compare(), public.moa_volunteer_comparison() from public,anon,authenticated;
grant execute on function moa_trial.compare(), public.moa_volunteer_comparison() to authenticated;
notify pgrst,'reload schema';
