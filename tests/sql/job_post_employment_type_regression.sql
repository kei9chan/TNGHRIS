-- Run against a migrated database. No test row is committed or visible to other sessions.
begin;
do $test$
declare
  kind text;
  post_id uuid;
  actual_constraint text;
begin
  foreach kind in array array['Full-Time', 'Part-Time', 'Contract', 'Weekender', 'Seasonal',
      'Seasonal (1 month)', 'Seasonal (2 months)', 'Seasonal (3 months)', 'Seasonal (12 months)']
  loop
    insert into public.job_posts (title, slug, description, employment_type, status)
    values ('Employment type test', 'test-' || gen_random_uuid(), 'Rollback-only fixture', kind, 'Draft')
    returning id into post_id;

    update public.job_posts set status = 'Published', published_at = now() where id = post_id;
    if not exists (select from public.job_posts where id = post_id and status = 'Published' and employment_type = kind)
    then raise exception 'Employment label did not survive publishing: %', kind; end if;

    insert into public.job_posts (title, slug, description, employment_type, status, published_at)
    values ('Direct publish test', 'test-' || gen_random_uuid(), 'Rollback-only fixture', kind, 'Published', now());
  end loop;

  foreach kind in array array['Unknown', 'Seasonal (0 months)', 'Seasonal (1 months)', 'Seasonal (3 month)', 'Seasonal (2.5 months)']
  loop
    begin
      insert into public.job_posts (title, slug, description, employment_type)
      values ('Invalid label test', 'test-' || gen_random_uuid(), 'Rollback-only fixture', kind);
      raise exception 'Unexpectedly accepted %', kind;
    exception when check_violation then
      get stacked diagnostics actual_constraint = constraint_name;
      if actual_constraint <> 'job_posts_employment_type_check' then raise; end if;
    end;
  end loop;
end;
$test$;
rollback;
