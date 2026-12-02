create table private.loan_acknowledgments (
 id uuid primary key default gen_random_uuid(),
 debt_id uuid not null references public.payroll_debts(id),
 version integer not null,
 employee_id uuid not null references public.hris_users(id),
 snapshot jsonb not null,
 state text not null default 'Pending' check(state in ('Pending','Acknowledged','Disputed')),
 note text not null default '',
 created_at timestamptz not null default now(),
 responded_at timestamptz,
 unique(debt_id,version)
);
alter table private.loan_acknowledgments enable row level security;
revoke all on private.loan_acknowledgments from public,anon,authenticated;

create function private.loan_ack_snapshot(d public.payroll_debts) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('source',d.debt_source,'original',d.original_amount,'opening',d.opening_balance,
 'paid',d.amount_already_paid,'issued',d.issued_on,'installment',d.installment,'first_date',d.first_deduction_date,
 'basis',d.deduction_basis,'term',d.term_count,'authority',d.authority_reference)
$$;

create function private.loan_ack_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare previous private.loan_acknowledgments; details jsonb;
begin
 if new.debt_kind not in ('existing_loan','previous_debt') or new.status in ('Cancelled','Rejected','Completed','Paid or closed') then return new;end if;
 details:=private.loan_ack_snapshot(new);
 select * into previous from private.loan_acknowledgments where debt_id=new.id order by version desc limit 1;
 if previous.id is null or previous.snapshot is distinct from details or previous.employee_id<>new.employee_id then
   insert into private.loan_acknowledgments(debt_id,version,employee_id,snapshot)
   values(new.id,coalesce(previous.version,0)+1,new.employee_id,details);
 end if;
 return new;
end $$;
create trigger loan_ack_changed after insert or update on public.payroll_debts
 for each row execute function private.loan_ack_changed();
insert into private.loan_acknowledgments(debt_id,version,employee_id,snapshot)
 select d.id,1,d.employee_id,private.loan_ack_snapshot(d) from public.payroll_debts d
 where d.debt_kind in ('existing_loan','previous_debt') and d.status not in ('Cancelled','Rejected','Completed','Paid or closed');

create function public.loan_acknowledgment_list(p_scope uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); oversight boolean;
begin
 oversight:=p_scope is not null and (private.payroll_debt_creator(p_scope) or private.payroll_debt_oversight_view(p_scope) or private.payroll_debt_is_designated_finance());
 return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'debt_id',d.id,'reference',d.record_number,'employee',h.full_name,
 'version',a.version,'snapshot',a.snapshot,'state',a.state,'note',a.note,'created_at',a.created_at,'responded_at',a.responded_at,
 'own',a.employee_id=actor,'can_remind',oversight,'connected',exists(select 1 from telegram_private.accounts t where t.user_id=a.employee_id),
 'reminder_state',(select j.state from telegram_private.jobs j where j.entity_id=a.id and j.category='loan_ack' order by j.created_at desc limit 1)) order by a.created_at desc),'[]')
 from private.loan_acknowledgments a join public.payroll_debts d on d.id=a.debt_id join public.hris_users h on h.id=a.employee_id
 where (case when oversight then d.scope_id=p_scope else a.employee_id=actor end)
 and a.version=(select max(x.version) from private.loan_acknowledgments x where x.debt_id=a.debt_id)
 and d.status not in ('Cancelled','Rejected','Completed','Paid or closed'));
end $$;

create function public.respond_loan_acknowledgment(p_id uuid,p_state text,p_note text default '') returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); a private.loan_acknowledgments; d public.payroll_debts;
begin
 select r.* into d from public.payroll_debts r join private.loan_acknowledgments x on x.debt_id=r.id where x.id=p_id for update of r;
 select * into a from private.loan_acknowledgments where id=p_id for update;
 if a.employee_id is distinct from actor or d.status in ('Cancelled','Rejected','Completed','Paid or closed') then raise exception 'Acknowledgment unavailable' using errcode='42501';end if;
 if a.version<>(select max(version) from private.loan_acknowledgments where debt_id=d.id) then raise exception 'Loan details changed. Refresh and review the latest balance.';end if;
 if a.state<>'Pending' then raise exception 'A response is already recorded';end if;
 if p_state not in ('Acknowledged','Disputed') or p_state is null then raise exception 'Choose a response';end if;
 if p_state='Disputed' and length(btrim(p_note))<5 then raise exception 'Describe the discrepancy';end if;
 update private.loan_acknowledgments set state=p_state,note=left(btrim(p_note),2000),responded_at=now() where id=p_id;
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value)
 values(d.id,'Employee loan acknowledgment',actor,case when p_state='Acknowledged' then 'Employee confirmed the recorded loan balance' else left(p_note,2000) end,
 jsonb_build_object('acknowledgment',a.id,'version',a.version,'state',p_state,'snapshot',a.snapshot));
 update telegram_private.jobs set state='cancelled' where entity_id=a.id and category='loan_ack' and state='pending';
end $$;

create function public.remind_loan_acknowledgment(p_id uuid) returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); a private.loan_acknowledgments; scope uuid; key text;
begin
 select * into a from private.loan_acknowledgments where id=p_id;
 select scope_id into scope from public.payroll_debts where id=a.debt_id and status not in ('Cancelled','Rejected','Completed','Paid or closed');
 if scope is null or not (private.payroll_debt_creator(scope) or private.payroll_debt_oversight_view(scope) or private.payroll_debt_is_designated_finance())
 then raise exception 'Loan oversight access required' using errcode='42501';end if;
 if a.state<>'Pending' or a.version<>(select max(version) from private.loan_acknowledgments where debt_id=a.debt_id) then raise exception 'This acknowledgment is no longer pending';end if;
 if not exists(select 1 from telegram_private.accounts where user_id=a.employee_id) then return 'Employee must connect Telegram from My Profile';end if;
 key:='loan-ack:'||a.id||':'||(now() at time zone 'Asia/Manila')::date;
 perform telegram_private.enqueue(a.employee_id,'loan_ack',key,a.id,'/dashboard');
 return 'Reminder queued or already sent today';
end $$;

alter function telegram_private.schedule_alerts() rename to schedule_alerts_before_loan_ack;
create function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
declare a record; local_now timestamp:=now() at time zone 'Asia/Manila';
begin
 perform telegram_private.schedule_alerts_before_loan_ack();
 if local_now::time < time '08:00' or local_now::time >= time '12:00' then return;end if;
 for a in select x.* from private.loan_acknowledgments x join public.payroll_debts d on d.id=x.debt_id
 where x.state='Pending' and x.version=(select max(version) from private.loan_acknowledgments where debt_id=d.id)
 and d.status not in ('Cancelled','Rejected','Completed','Paid or closed') loop
 perform telegram_private.enqueue(a.employee_id,'loan_ack','loan-ack:'||a.id||':'||local_now::date,a.id,'/dashboard');
 end loop;
end $$;

alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_loan_ack;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if j.category='loan_ack' then return exists(select 1 from private.loan_acknowledgments a join public.payroll_debts d on d.id=a.debt_id
 where a.id=j.entity_id and a.employee_id=j.user_id and a.state='Pending'
 and a.version=(select max(version) from private.loan_acknowledgments where debt_id=d.id)
 and d.status not in ('Cancelled','Rejected','Completed','Paid or closed'));end if;
 return telegram_private.deliverable_before_loan_ack(j);
end $$;
do $$
declare definition text:=pg_get_functiondef('telegram_private.enqueue(uuid,text,text,uuid,text,jsonb)'::regprocedure);
begin
 if strpos(definition,'p_category<>''guest_manager_request'' and')=0 then raise exception 'Unexpected Telegram enqueue body';end if;
 execute replace(definition,'p_category<>''guest_manager_request'' and','p_category not in (''guest_manager_request'',''loan_ack'') and');
end $$;
revoke all on function private.loan_ack_snapshot(public.payroll_debts),private.loan_ack_changed(),telegram_private.schedule_alerts(),telegram_private.deliverable(telegram_private.jobs) from public,anon,authenticated;
revoke all on function public.loan_acknowledgment_list(uuid),public.respond_loan_acknowledgment(uuid,text,text),public.remind_loan_acknowledgment(uuid) from public,anon;
grant execute on function public.loan_acknowledgment_list(uuid),public.respond_loan_acknowledgment(uuid,text,text),public.remind_loan_acknowledgment(uuid) to authenticated;
