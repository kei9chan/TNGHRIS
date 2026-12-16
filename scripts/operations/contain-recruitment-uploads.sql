-- Separate, explicit containment step. Run on the verified HRIS target only.
-- Can also run before the viewer in an emergency. Never re-enable public reads.
begin;
set local lock_timeout='3s';
do $$
begin
  perform 1 from storage.buckets where id='recruitment-uploads'
    and name='recruitment-uploads' for update;
  if not found then raise exception 'Expected HRIS recruitment bucket missing'; end if;
  update storage.buckets set public=false
  where id='recruitment-uploads' and public is distinct from false;
  if not exists (select 1 from storage.buckets where id='recruitment-uploads' and public is false)
    then raise exception 'Recruitment bucket privacy verification failed'; end if;
end $$;
commit;
