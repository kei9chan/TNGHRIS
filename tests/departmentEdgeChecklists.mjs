import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {createReviewFixture,id} from './operationsReviewFixture.mjs';

const db=await createReviewFixture();
const query=async(sql,args=[]) => (await db.query(sql,args)).rows;
const scalar=async(sql,args=[]) => Object.values((await query(sql,args))[0])[0];
const migrate=name=>readFileSync('supabase/migrations/'+name+'.sql','utf8');
try {
  const accountability=migrate('20261122010122_checklist_accountability');
  // Install the case table and shift-end resolver independently of mail workers.
  await db.exec(accountability.slice(0,accountability.indexOf('create function operations_private.sync_checklist_cases')));
  await db.exec(migrate('20261231234038_scoped_department_edge_checklist_windows_and_followup'));
  const day=await scalar("select ((now() at time zone 'Asia/Manila')::date+1)::text");
  const published=async(emp,start,end,kind='work',pending=false)=>{
    const row={date:day,kind,start,end};
    return scalar(`insert into payroll_schedule_publications(employee_id,business_unit_id,effective_from,effective_to,snapshot,approval_required)
      values($1,$2,$3,$3,$4,$5) returning id`,[id(emp),id(1),day,[row],pending]);
  };
  await published(13,'07:00','16:00');
  await published(15,'11:00','20:00');
  await published(13,'05:00','14:00','work',true);
  const c={department_edge:'first',frequency:'daily',interval:1,start_date:day,end_date:'',mode:'shift',execution:'shared',
    timezone:'Asia/Manila',anchor:'fixed',start_time:'08:00',end_time:'10:00',due_time:'10:00',end_day_offset:0,due_day_offset:0,
    department_id:id(3),employee_ids:[],backup_ids:[],preferred_owner:'',auto_backup:false,allow_claim:true,
    month_day:1,short_month:'skip',horizon_days:1,grace_minutes:15,remind_before:30,overdue_every:0,priority:'Normal'};
  await db.exec(`set test.actor='${id(11)}'`);
  const window=async edge=>scalar("select to_char((operations_private.department_edge_window($1,$2,$3,$4)->>'due')::timestamptz at time zone 'Asia/Manila','HH24:MI')",[c,day,id(1),edge]);
  assert.equal(await window('first'),'09:00');
  assert.equal(await window('last'),'20:00');
  assert.equal(await window('fixed'),'10:00');
  const template=await scalar('select public.ops_save_template(null,$1,$2,$3,null,true)',[id(1),'checklist',
    {title:'Example team opening',category:'Opening',items:[{snapshot:{title:'Inspect counter'},required:true,response_type:'yes_no'}]}]);
  const version=await scalar('select id from ops_template_versions where template_id=$1',[template]);
  const rule=await scalar("select operations_private.save_rule(null,$1,'Team opening',$2,$3,'Active',null,'test')",[id(1),version,c]);
  await query('insert into operations_private.department_edge_rules(rule_id,unit_id,department_id,recipient,edge) values($1,$2,$3,$4,$5)',[rule,id(1),id(3),id(11),'first']);
  const refresh=async()=>query('select operations_private.generate_rule($1,now())',[rule]);
  const active=()=>query("select assignee_id from ops_assignments where status <> 'Cancelled'");
  await refresh();
  await refresh();
  assert.deepEqual(await active(),[{assignee_id:id(13)}]);
  await published(13,'07:00','16:00','rest');
  await refresh();
  assert.deepEqual(await active(),[{assignee_id:id(15)}]);
  const missed=()=>scalar("select count(*)::int from notifications where dedupe_key like 'ops-review:work-overdue:%'");
  const remind=async()=>query("select operations_private.department_edge_followup(id,due_at+interval '1 minute') from ops_occurrences");
  await db.exec("update ops_checklist_runs set submitted_at=now()");
  await remind();
  assert.equal(await missed(),0);
  await db.exec("update ops_checklist_runs set submitted_at=null");
  await remind();
  await remind();
  assert.equal(await missed(),1);
  assert.equal(await scalar("select user_id from notifications where dedupe_key like 'ops-review:work-overdue:%'"),id(11));
  assert.equal(await scalar("select has_table_privilege('authenticated','operations_private.department_edge_rules','SELECT')"),false);
  console.log('PASS: approved shifts, fixed windows, rest-day reassignment, duplicate retries, on-time and missed work, restricted recipient.');
} finally { await db.close(); }
