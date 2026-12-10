-- Read a specific acknowledgment version, including older receipts.
create or replace function public.loan_acknowledgment_form(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor();
begin
 return (select jsonb_build_object(
  'id',a.id,'reference',d.record_number,'employee',h.full_name,'version',a.version,
  'loan_id',d.id,
  'can_attach',private.payroll_debt_creator(d.scope_id) and a.state='Pending'
    and d.status not in ('Cancelled','Rejected','Completed','Paid or closed')
    and not exists(select from private.loan_acknowledgments newer where newer.debt_id=d.id and newer.version>a.version),
  'documents',(select coalesce(jsonb_agg(to_jsonb(doc) order by doc.added_at nulls last,doc.name),'[]'::jsonb)
    from (
      select coalesce(nullif(p.file_name,''),nullif(p.document_title,''),'Supporting document') as name,
        p.storage_path,p.secure_url,p.added_at
      from public.payroll_debt_documents p where p.debt_id=d.id and
        ((p.source_type='Upload' and split_part(p.storage_path,'/',1)=d.id::text)
          or (p.source_type='Link' and p.secure_url ~* '^https://'))
      union all
      select coalesce(nullif(d.document_name,''),'Supporting document'),d.document_path,null::text,null::timestamptz
      where split_part(d.document_path,'/',1)=d.id::text and not exists
        (select from public.payroll_debt_documents p where p.debt_id=d.id and p.storage_path=d.document_path)
    ) doc),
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

-- Permit private file downloads for the same loans and users the form can display.
create function private.loan_form_attachment_readable(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.payroll_debts d join public.hris_users h
   on h.id=public.current_hris_user_id() and h.auth_user_id=auth.uid() and lower(h.status)='active'
   where d.id::text=split_part(object_name,'/',1)
   and exists(select from private.loan_acknowledgments a where a.debt_id=d.id and
     (a.employee_id=h.id or private.loan_can_view(d.scope_id)))
   and (d.document_path=object_name or exists(select from public.payroll_debt_documents doc
     where doc.debt_id=d.id and doc.source_type='Upload' and doc.storage_path=object_name)))
$$;
revoke all on function private.loan_form_attachment_readable(text) from public,anon;
grant execute on function private.loan_form_attachment_readable(text) to authenticated;
create policy loan_acknowledgment_attachment_read on storage.objects for select to authenticated
using (case when bucket_id='payroll-debt-documents' then private.loan_form_attachment_readable(name) else false end);
