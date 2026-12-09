-- Job posts store the label shown on the career site, including a seasonal term.
-- Keep this constraint aligned with utils/hiringEmployment.ts.
alter table public.job_posts
  drop constraint job_posts_employment_type_check,
  add constraint job_posts_employment_type_check check (
    employment_type in ('Full-Time', 'Part-Time', 'Contract', 'Seasonal', 'Weekender')
    or employment_type = 'Seasonal (1 month)'
    or employment_type ~ '^Seasonal \(([2-9]|[1-9][0-9]+) months\)$'
  );
