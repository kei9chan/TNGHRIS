-- Read a specific acknowledgment version, including older receipts.
create function public.loan_acknowledgment_form(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor();
begin
 return (select jsonb_build_object(
  'id',a.id,'reference',d.record_number,'employee',h.full_name,'version',a.version,
  'snapshot',a.snapshot,'state',a.state,'note',a.note,'signature',a.signature,
  'signer_name',a.signer_name,'responded_at',a.responded_at,
  'consent_text',case when a.state='Pending' then private.loan_transfer_consent() else a.consent_text end,
  'can_respond',a.employee_id=actor and a.state='Pending'
    and d.status not in ('Cancelled','Rejected','Completed','Paid or closed')
    and not exists(select from private.loan_acknowledgments newer where newer.debt_id=d.id and newer.version>a.version)
 ) from private.loan_acknowledgments a join public.payroll_debts d on d.id=a.debt_id
 join public.hris_users h on h.id=a.employee_id
 where a.id=p_id and (a.employee_id=actor or private.loan_can_view(d.scope_id)));
end $$;
revoke all on function public.loan_acknowledgment_form(uuid) from public,anon;
grant execute on function public.loan_acknowledgment_form(uuid) to authenticated;
