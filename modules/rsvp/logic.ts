export type Employer={employer?:string|null;employer_source?:'payroll'|'review'|'individual'|'unmapped'|'conflict'|null};
export type Person=Employer & {id:string;name:string;unit:string;channel:string;role:string;shared:boolean};
export type Member=Employer & {person:string;name:string;unit_name:string;channel:string;changed:boolean;response?:string;
 reason?:string;answered_at?:string;delivery?:string;reminders:number;present?:boolean|null};
export type Timer={audience:string;due:string};
export type Notice=Employer & {rsvp_deadline?:string;category?:string;formatting?:unknown;id?:string;revision?:number;title:string;body:string;venue:string;starts_at:string;
 paid:boolean;kind:string;reason_required:boolean;state?:string;release_locked?:boolean;sent_at?:string;send_at?:string;total?:number;
 members?:Member[];timers?:Timer[];history?:{action:string;person?:string;at_time:string}[];
 response?:string;reason?:string;answered_at?:string};
export const labels:Record<string,string>={attending:'Attending',unable:'Unable to attend',ack:'Acknowledged',read:'Read',pending:'No response'};
export const fmt=(date?:string)=>date?new Date(date).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}):'—';
export const local=(date?:string)=>date?new Date(Date.parse(date)+28800000).toISOString().slice(0,16):'';
export const instant=(s:string)=>s?new Date(s+':00+08:00').toISOString():null;
export function changeUnit(ids:string[],group:string[],checked:boolean){
 const set=new Set(ids);for(const id of group)checked?set.add(id):set.delete(id);return [...set];
}
export function countReplies(rows:Member[]){
 return {answered:rows.filter(x=>x.response).length,pending:rows.filter(x=>!x.response).length,
 attending:rows.filter(x=>x.response==='attending').length,unable:rows.filter(x=>x.response==='unable').length};
}
export function safeCSV(rows:Member[]){
 const cell=(v:unknown)=>{const s=String(v??'');return '"'+(/^[\s\uFEFF]*[=+\-@]/.test(s)?"'":'')+s.replace(/"/g,'""')+'"'};
 return '\uFEFF'+[['Employee','Business unit','Employer','Channel','Telegram job','Response','Acknowledged (Manila)','Reminders','Check-in'],
 ...rows.map(r=>[r.name,r.unit_name,r.employer,r.channel,r.delivery,labels[r.response||'pending'],fmt(r.answered_at),r.reminders,
 r.present==null?'Unmarked':r.present?'Present':'Absent'])].map(row=>row.map(cell).join(',')).join('\r\n');
}

export function employerCounts(rows:Employer[]){
 const counts=new Map<string,number>();
 for(const {employer} of rows)if(employer)counts.set(employer,(counts.get(employer)||0)+1);
 return Array.from(counts.entries()).sort(([a],[b])=>a.localeCompare(b));
}
export function reviewedEmployers(rows:Member[]){
 return Object.fromEntries(rows.map(r=>[r.person,[r.employer,r.employer_source]]));
}
