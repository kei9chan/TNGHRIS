import {useEffect} from 'react';
import {employeeHelpRead} from './employeeHelpRead';
import type {PublishedWeek} from './personalSchedule';

export async function myPublishedWeeks(viewer:string,start:string,count:number){
 const rows=await employeeHelpRead<PublishedWeek[]>('get_my_published_weeks',{p_start:start,p_count:count});
 if(!Array.isArray(rows)||rows.some(r=>r.employeeId!==viewer||!r.activeVersion||!Array.isArray(r.before)))throw Error('Unable to verify your published schedule. Please retry.');
 return rows;
}

// A supervisor may approve on a different device. Refresh visible schedules
// on return and periodically without moving the employee's selected date.
export function useScheduleRefresh(refresh:()=>void){
 useEffect(()=>{
  let timer:number;
  function update(){
   clearTimeout(timer);
   if(!document.hidden)timer=window.setTimeout(refresh,120);
  }
  const interval=window.setInterval(update,60000);
  document.addEventListener('visibilitychange',update);
  window.addEventListener('focus',update);
  window.addEventListener('schedule-help-updated',update);
  return()=>{
   clearInterval(interval);clearTimeout(timer);
   document.removeEventListener('visibilitychange',update);
   window.removeEventListener('focus',update);
   window.removeEventListener('schedule-help-updated',update);
  };
 },[refresh]);
}
