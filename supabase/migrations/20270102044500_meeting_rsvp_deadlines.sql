-- No backfill or requeue. Keep existing release guards and privileges.
alter table private.rsvp_notices add column rsvp_deadline timestamptz;
do $migration$
declare src text; previous text;
begin
 src:=pg_get_functiondef('public.announcement_rsvp(text,jsonb)'::regprocedure);
 previous:=src;
 src:=replace(src,$old$a.starts_at,$old$,$new$a.rsvp_deadline,a.starts_at,$new$);
 if src=previous then raise exception 'Unexpected announcement_rsvp version';end if;
 previous:=src;
 src:=replace(src,$old$-- Older clients$old$,$new$update private.rsvp_notices set rsvp_deadline=case when k='meeting' then
    case when args ? 'rsvp_deadline' then (args->>'rsvp_deadline')::timestamptz else rsvp_deadline end end where id=nid;
  if exists(select from private.rsvp_notices where id=nid and rsvp_deadline>=starts_at) then
   raise exception 'Choose an RSVP deadline before the meeting';end if;
  -- Older clients$new$);
 if src=previous then raise exception 'Unexpected announcement_rsvp version';end if;
 previous:=src;
 src:=replace(src,$old$if jsonb_array_length(args->'timers')$old$,$new$if n.kind='meeting' and (n.rsvp_deadline is null or n.rsvp_deadline<=ts or n.rsvp_deadline>=n.starts_at) then
   raise exception 'Edit the draft and set an RSVP deadline after release and before the meeting';end if;
  if jsonb_array_length(args->'timers')$new$);
 if src=previous then raise exception 'Unexpected announcement_rsvp version';end if;
 previous:=src;
 src:=replace(src,$old$for item in select value from jsonb_array_elements(args->'timers') loop$old$,$new$for item in select value from jsonb_array_elements(args->'timers') loop
   if item->>'audience'='pending' and (item->>'due')::timestamptz>=n.rsvp_deadline then
    raise exception 'Pending reminders must precede the RSVP deadline';end if;$new$);
 if src=previous then raise exception 'Unexpected announcement_rsvp version';end if;
 execute src;
 src:=pg_get_functiondef('private.rsvp_notify(uuid,text,uuid)'::regprocedure);
 previous:=src;
 src:=replace(src,$old$'starts_at',n.starts_at$old$,$new$'rsvp_deadline',n.rsvp_deadline,'starts_at',n.starts_at$new$);
 if src=previous then raise exception 'Unexpected rsvp_notify version';end if;
 previous:=src;
 src:=replace(src,$old$if audience='initial' then
  if n.state$old$,$new$if n.rsvp_deadline<=now() then
  if audience='pending' then return 0;end if;
  if audience='initial' then raise exception 'RSVP deadline passed';end if;
 end if;
 if audience='initial' then
  if n.state$new$);
 if src=previous then raise exception 'Unexpected rsvp_notify version';end if;
 execute src;
 src:=pg_get_functiondef('private.rsvp_answer(uuid,uuid,text,text,boolean)'::regprocedure);
 previous:=src;
 src:=replace(src,$old$if not found or n.starts_at<=now()$old$,$new$if not found or n.starts_at<=now() or n.rsvp_deadline<=now()$new$);
 if src=previous then raise exception 'Unexpected rsvp_answer version';end if;
 execute src;
end $migration$;
