import { supabase } from '../../services/supabaseClient';

export async function request<T>(action: string, payload: object = {}): Promise<T> {
  const {data, error} = await supabase.rpc('hris_deliverables', {p_action: action, p_data: payload});
  if (error) throw new Error(error.message);
  return data as T;
}
export const frequencies = {
  daily:'Every day', weekdays:'Mon–Fri', selected:'Selected days', weekly:'Weekly', monthly:'Monthly', once:'One time'
};
export const sources = {
  manual:'Written update only', offer:'Job offers', nte:'Notices to explain', pan:'Personnel action notices', requisition:'Job requests'
};
export type Plan = {
  id?:string; revision?:number; name:string; instructions:string; source:keyof typeof sources;
  people:string[]; room:string|null; frequency:keyof typeof frequencies; weekdays:number[]; starts:string;
  remind:string; due:string; due_days:number; follow_minutes:number|null; escalate_to:string|null;
  escalate_minutes:number; state:'active'|'paused'|'inactive'; next_day?:string|null;
};
export type Settings = {
  head:string|null; linked:boolean;
  rooms:{id:string;title:string;enabled:boolean}[];
  employees:{id:string;name:string;code:string;unit:string;linked:boolean}[];
  plans:Plan[];
};
export type Row = {
  cycle:string; day:string; name:string; source:Plan['source']; due_at:string;
  submitted_at:string|null; note:string|null; channel:'hris'|'telegram'|null; no_items:boolean;
};
export type Personal = Row & {instructions:string; pending_count:number|null};
export type Mine = {
  manager:boolean; rows:Personal[]; escalations:{cycle:string;name:string;due_at:string;waiting:string[]}[];
};
export type Assignment = Row & {
  plan:string; person:string; employee:string; room:string; remind_at:string;
  reminder:string|null; follow_up:string|null; escalated_at:string|null;
};
const zone = 'Asia/Manila';
const dateFormat = new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
const longFormat = new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',year:'numeric'});
const timeFormat = new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'});
export const today = () => dateFormat.format(new Date());
export const dayLabel = (s:string) => s ? longFormat.format(new Date(s)) : '—';
export const shift = (day:string,n:number) => day ? new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10) : '';
export const clock = (s:string) => s ? timeFormat.format(new Date(s.includes('T') ? s : '2000-01-01T'+s+'+08:00')) : '';
export const stamp = (s:string) => dayLabel(s)+' · '+clock(s);
export const percent = (n:number,total:number) => total ? Number((n*100/total).toFixed(1))+'%' : '—';
export const status = (x:Row, now=Date.now()) => x.submitted_at ? 'Submitted' : Date.parse(x.due_at)<now ? 'Overdue' : 'Pending';
export const days = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export function recurrence(p:Plan) {
  if (p.frequency==='selected') return p.weekdays.map(n=>days[n-1]).join(', ') || 'Select days';
  if (p.frequency==='weekly' && p.starts) return 'Every '+days[(new Date(p.starts).getUTCDay()+6)%7];
  if (p.frequency==='monthly' && p.starts) return 'Monthly on day '+Number(p.starts.slice(8));
  if (p.frequency==='once') return dayLabel(p.starts);
  return frequencies[p.frequency];
}
export const timing = (p:Plan) => recurrence(p)+' · '+clock(p.remind)+' → '+clock(p.due)+(p.due_days?' (+'+p.due_days+'d)':'');
export const personName = (s:Settings,id:string) => s.employees.find(x=>x.id===id)?.name || 'Inactive employee';
export const roomName = (s:Settings,id:string|null) => s.rooms.find(x=>x.id===id)?.title || 'Choose a group';
export const newPlan = (head:string|null):Plan => ({
  name:'', instructions:'', source:'manual', people:[], room:null, frequency:'weekdays', weekdays:[],
  starts:today(), remind:'08:00', due:'10:00', due_days:0, follow_minutes:15,
  escalate_to:head, escalate_minutes:60, state:'paused'
});
export const failure = (e:unknown) => e instanceof Error ? e.message : 'Could not load deliverables. Try again.';
