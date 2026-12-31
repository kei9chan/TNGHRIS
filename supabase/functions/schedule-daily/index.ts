type Action={kind:'submit'|'team'|'hr';week:string};
const env=(name:string)=>Deno.env.get(name)?.trim()||'';
export function reminder(actions:Action[]){
 const lines=actions.map(a=>{
  if(!/^\d{4}-\d\d-\d\d$/.test(a.week))throw Error();
  const date=new Date(a.week+'T00:00:00Z').toLocaleDateString('en-PH',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
  const origin='https://hris.thenextperience.com';
  if(a.kind==='submit')return 'Submit your schedule for the week of '+date+'\n'+origin+'/dashboard?scheduleWeek='+a.week+'#my-schedule-submission';
  if(a.kind==='team')return 'Review missing or unpublished team schedules for the week of '+date+'\n'+origin+'/payroll/timekeeping?week='+a.week;
  if(a.kind==='hr')return 'Review overdue schedules in Schedule Compliance\n'+origin+'/payroll/schedule-compliance';
  throw Error();
 });
 const self=actions.some(a=>a.kind==='submit');
 return {
  subject:self?'Please submit your weekly schedule':'Weekly schedules need your attention',
  text:['Please sign in to HRIS to complete the following.',...lines,
   ...(self?['Choose a shift or rest day for each required date and select Submit. Reminders for that week stop when you submit. If it is returned for revision, please resubmit.']:[]),
   'If a date has closed or a record looks incorrect, contact HR.'].join('\n\n')
 };
}
async function rpc(name:string,args:object){
 const key=env('SUPABASE_SERVICE_ROLE_KEY');
 const res=await fetch(env('SUPABASE_URL')+'/rest/v1/rpc/'+name,{method:'POST',
  headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify(args),signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error();
 return name==='finish_schedule_compliance_email'||res.status===204?null:res.json();
}
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return new Response(null,{status:405});
 let ticket;
 try{const raw=await req.text();if(raw.length>96)throw Error();ticket=JSON.parse(raw).ticket;}catch{return new Response(null,{status:400});}
 if(typeof ticket!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ticket))return new Response(null,{status:401});
 let claim;
 try{claim=await rpc('redeem_schedule_digest',{p_ticket:ticket});}catch{return new Response(null,{status:503});}
 if(!claim)return new Response(null,{status:204});
 let provider=null,error=null;
 try{
  const from=env('RESEND_FROM_EMAIL')||env('APPROVAL_EMAIL_FROM');
  if(!from||!env('RESEND_API_KEY'))throw Error('configuration');
  const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
   Authorization:'Bearer '+env('RESEND_API_KEY'),'Content-Type':'application/json','Idempotency-Key':'schedule-daily/'+claim.id},
   body:JSON.stringify({from,to:[claim.email],...reminder(claim.actions)}),signal:AbortSignal.timeout(10000)});
  const result=await res.json().catch(()=>({}));
  if(res.ok && typeof result.id==='string')provider=result.id;
  else error='Provider status '+res.status;
 }catch(e){error=e instanceof Error && e.message==='configuration'?'Mail configuration unavailable':'Delivery unconfirmed';}
 try{await rpc('finish_schedule_compliance_email',{p_id:claim.id,p_token:claim.token,p_provider:provider,p_error:error});}
 catch{return new Response(null,{status:503});}
 return new Response(null,{status:provider?204:503});
});
