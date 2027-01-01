import { readFileSync } from 'node:fs';
export async function evidenceFixture(f) {
  const { db, worker, scalar } = f;
  await db.exec(`
 create table private.file_review_roster(emp uuid primary key);
 insert into private.file_review_roster values('${worker}');
 create schema offboarding_access;
 create table offboarding_access.grants(checklist_id uuid,employee_id uuid,token_hash text,expires_at timestamptz,revoked_at timestamptz);
 create function public.offboarding_portal(p_token text,p_task text,p_response text) returns jsonb language plpgsql as $$
 begin
 if not exists(select from offboarding_access.grants where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') and expires_at>now() and revoked_at is null)
 or current_setting('test.completed',true)='yes' then raise insufficient_privilege;end if;
 return '{}';end $$;
`);
  await db.exec(readFileSync('supabase/migrations/20270101060000_document_evidence.sql', 'utf8'));
  const act = (name, action, args = {}) =>
    scalar('select public.' + name + '($1,$2)', [action, JSON.stringify(args)]);
  return {
    ev: (action, args) => act('document_evidence', action, args),
    sample: (action, args) => act('document_sample', action, args),
    exit: (token, copy = null) => scalar('select public.document_exit($1,$2)', [token, copy]),
  };
}
