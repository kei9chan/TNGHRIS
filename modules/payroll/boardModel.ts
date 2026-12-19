import {Role} from '../../types';
import type {Approval} from './approvals';
import {actionable,sameCutoff,type Person,type Ticket} from './overviewModel';
import {payrollCycleForCutoff,payrollCycleForRelease} from './payrollCycle';
import {validCutoff,type Selection} from './workspace';

export const boardMember=(p:Person)=>p.role===Role.BOD || !!p.roles?.includes(Role.BOD);
export const boardStep=(r:Ticket)=>r.kind==='regular' && (r.step===4 || r.step===5);
export function ticketFor(a:Approval):Ticket{
  const {scopeId,step,mode,stage,canAct,current,paid,returned,id}=a;
  const {from,to,version,kind}=a.source;
  return {scopeId,step,mode,stage,canAct,current,paid,returned,id,from,to,version,kind};
}
export const selectionFor=(t:Ticket):Selection=>({scope:t.scopeId,from:t.from,to:t.to});
export function previousPeriod(t:Ticket):Selection|null{
  if(!validCutoff(t.from,t.to) || t.kind!=='regular')return null;
  const cycle=payrollCycleForCutoff(t.from,t.to);
  if(!cycle)return null;
  const release=new Date(cycle.releaseDate+'T00:00:00Z');
  release.setUTCMonth(release.getUTCMonth()-1);
  const {from,to}=payrollCycleForRelease(release.toISOString().slice(0,10));
  return {scope:t.scopeId,from,to};
}
export function baseline(t:Ticket,rows:Ticket[]){
  const prior=previousPeriod(t);
  if(!prior)return;
  const candidates=rows.filter(r=>sameCutoff(r,prior) && r.id!==t.id && r.kind==='regular' &&
    r.mode===t.mode && r.step===6 && r.current===true && r.returned===false);
  return candidates.length===1?candidates[0]:undefined;
}
export function sameVersion(t:Ticket,a:Approval){
  const fresh=ticketFor(a);
  return (Object.keys(fresh) as (keyof Ticket)[]).every(key=>t[key]===fresh[key]);
}
export function verifyDecision(run:Approval,fresh:Approval){
  const ticket=ticketFor(run);
  if(!boardStep(ticket)||!actionable(ticket)||!sameVersion(ticket,fresh) ||
    JSON.stringify(run.source)!==JSON.stringify(fresh.source) ||
    JSON.stringify(run.actions)!==JSON.stringify(fresh.actions))
    throw Error('Refresh the selected payroll before deciding.');
}

// All additions and comparisons are in integer centavos. Never fill missing money with zero.
export function cents(v:unknown){
  if(typeof v!=='string' && typeof v!=='number')throw Error('Missing amount');
  const text=String(v);
  if(!/^-?\d+(?:\.\d{1,2}0*)?$/.test(text))throw Error('Invalid amount');
  const [whole,fraction='']=text.replace('-','').split('.');
  const value=Number(whole+fraction.padEnd(2,'0').slice(0,2));
  if(!Number.isSafeInteger(value))throw Error('Amount out of range');
  return text.startsWith('-')?-value:value;
}
const currency=new Intl.NumberFormat('en-PH',{currency:'PHP',style:'currency'});
export const pesos=(v:number)=>currency.format(v/100);
export const signed=(v:number)=>(v>0?'+':v<0?'−':'')+pesos(Math.abs(v));
export function percent(now:number,prior:number){
  if(prior<=0)return null;
  const n=100*(now-prior)/prior;
  return (n>0?'+':'')+n.toFixed(1)+'%';
}

type Entry=Approval['source']['employees'][number];
type PersonPay={name:string;gross:number;deductions:number;net:number;deferred:boolean};
type Snapshot={net:number;gross:number;deductions:number;people:Map<string,PersonPay>;parts:Map<string,number>};
export type Watch={name:string;reason:string;before?:number;after?:number};
export type Driver={label:string;change:number};

function category(line:NonNullable<Entry['lines']>[number]){
  const label=(line.label||'').toLowerCase();
  if(label.includes('night premium'))return 'Night premium';
  if(label==='approved actual overtime' || label==='overtime')return 'Overtime';
  if(label.includes('worked-day premium'))return 'Worked-day premiums';
  if(label.includes('unpaid minutes'))return 'Unpaid time';
  if(label.includes('allowance'))return 'Allowances';
  if(label.startsWith('calendar-prorated semi-monthly basic') ||
    label.startsWith('regular base /') || label==='basic pay')return 'Basic pay and paid time';
  return 'Other gross pay';
}
function add(a:number,b:number){
  if(!Number.isSafeInteger(a+b))throw Error('Amount out of range');
  return a+b;
}
export function snapshot(source:Approval['source']):Snapshot{
  const net=cents(source.net),gross=cents(source.gross),deductions=cents(source.deductions);
  const parts=new Map<string,number>(),people=new Map<string,PersonPay>();
  const record=(k:string,v:number)=>parts.set(k,add(parts.get(k)??0,v));
  let staffGross=0,staffDed=0,staffNet=0;
  if(!Array.isArray(source.employees)||!source.employees.length)throw Error('Missing employee totals');
  for(const e of source.employees){
    const g=cents(e.gross),d=cents(e.deductions),n=cents(e.net);
    if(!e.employeeId||people.has(e.employeeId)||add(g,-d)!==n)throw Error('Check employee totals');
    const deferred=[...(e.loans||[]),...(e.otherDeductions||[])].some(x=>'deferred' in x && x.deferred!=null && cents(x.deferred)>0);
    people.set(e.employeeId,{name:e.employeeName||'Employee',gross:g,deductions:d,net:n,deferred});
    staffGross=add(staffGross,g);staffDed=add(staffDed,d);staffNet=add(staffNet,n);
    let lines=0;
    for(const line of e.lines||[]){
      const amount=cents(line.amount);
      record(category(line),amount);
      lines=add(lines,amount);
    }
    // Saved net payroll can contain gross-ups or components outside the gross lines.
    record('Other gross pay',add(g,-lines));
    record('Employee deductions',-d);
  }
  if(staffGross!==gross||staffDed!==deductions||staffNet!==net||add(gross,-deductions)!==net)
    throw Error('Check version totals');
  return {net,gross,deductions,people,parts};
}
export function compare(current:Snapshot,prior?:Snapshot){
  const drivers:Driver[]=[],watch:Watch[]=[];
  if(prior){
    for(const label of new Set([...current.parts.keys(),...prior.parts.keys()])){
      const change=add(current.parts.get(label)??0,-(prior.parts.get(label)??0));
      if(change)drivers.push({label,change});
    }
    drivers.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
    if(drivers.reduce((v,d)=>add(v,d.change),0)!==add(current.net,-prior.net))throw Error('Check drivers');
  }
  for(const [id,p] of current.people){
    const old=prior?.people.get(id),reasons:string[]=[];
    if(p.net<=0)reasons.push('Zero or negative net pay');
    if(p.deferred)reasons.push('Deferred deduction');
    if(prior && !old)reasons.push('Only on this payroll');
    if(old && old.net!==p.net){
      if(old.net<=0)reasons.push('Prior net was zero or negative');
      else if(Math.abs(p.net-old.net)>=old.net/5)reasons.push('Net changed by 20% or more');
    }
    if(reasons.length)watch.push({name:p.name,reason:reasons.join(' · '),before:old?.net,after:p.net});
  }
  if(prior)for(const [id,p] of prior.people)if(!current.people.has(id))
    watch.push({name:p.name,reason:'Only on the previous payroll',before:p.net});
  return {drivers,watch,delta:prior?current.net-prior.net:null};
}
