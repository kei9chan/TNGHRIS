-- Cancel a pending filing without recording a rejection or sending it to timekeeping.
alter table public.wfh_requests drop constraint wfh_requests_status_check,
  add constraint wfh_requests_status_check check (status in (
    'WFH_PENDING_SUBMISSION','WFH_PENDING_DEPT_HEAD_APPROVAL','WFH_PENDING_BOD_APPROVAL',
    'WFH_FOR_TIMEKEEPING','WFH_REJECTED','Cancelled'
  ));
