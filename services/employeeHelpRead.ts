import {boundedAuthRead,supabase} from './supabaseClient';

// Only reads are safe to retry. Keep one deadline even if the session lock stalls.
type ReadName='get_unit_published_schedule'|'get_my_published_weeks'|'get_schedule_request_form'|'get_schedule_help'|'staff_calendar_dates'|'get_attendance_issues'|'get_missed_punches'|'get_attendance_channels';
export async function employeeHelpRead<T>(name:ReadName,args:Record<string,unknown>={}):Promise<T>{
 try{
  const {data,error}=await boundedAuthRead(async signal=>{
   const result=await supabase.rpc(name,args).abortSignal(signal);
   return {data:result.data,error:result.error && {...result.error,status:result.status}};
  });
  if(error||data==null)throw Error();
  return data as T;
 }catch{
  throw new Error('Could not load this information. Check your connection and try again.');
 }
}

// A write can commit after a network failure. Never resend it automatically.
export async function saveHelpRequest(name:string,args:Record<string,unknown>){
 const controller=new AbortController();
 let timer:ReturnType<typeof setTimeout>|undefined;
 const uncertain='Save confirmation unavailable. Check My requests before trying again.';
 try{
  const {data,error,status}=await Promise.race([
   Promise.resolve(supabase.rpc(name,args).abortSignal(controller.signal)),
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error(uncertain)),20000);})
  ]);
  if(error)throw Error(!status||status>=500?uncertain:error.message);
  return data;
 }finally{clearTimeout(timer);controller.abort();}
}
