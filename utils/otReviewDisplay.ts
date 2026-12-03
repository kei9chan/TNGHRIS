export type OtTimes = {date: string;start_time: string|null;end_time: string|null;end_date?: string|null};
export function otInterval(row: OtTimes) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !row.start_time || !row.end_time) return null;
  const time = (value: string) => /^\d{2}:\d{2}(:\d{2})?$/.test(value) ? value.length===5?value+':00':value : '';
  const startTime=time(row.start_time),endTime=time(row.end_time);
  if (!startTime || !endTime) return null;
  const inferred=new Date(row.date+'T00:00:00Z');
  if (endTime<startTime) inferred.setUTCDate(inferred.getUTCDate()+1);
  const endDate=row.end_date || inferred.toISOString().slice(0,10);
  const start=Date.parse(`${row.date}T${startTime}+08:00`),end=Date.parse(`${endDate}T${endTime}+08:00`);
  if (!Number.isFinite(start)||!Number.isFinite(end)) return null;
  const format=(v:number)=>new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).format(v);
  return {start,end,endDate,minutes:Math.round((end-start)/60000),overnight:endDate!==row.date,label:`${format(start)} → ${format(end)}`};
}
export const otTimeLabel=(row:OtTimes)=>otInterval(row)?.label || 'Duration supplied manually';
type ReviewRow={requestedMinutes:number|null;reviewedMinutes:number|null;status:string};
export function displayedOtTotals(rows:ReviewRow[]) {
  return {
    requested:rows.every(r=>r.requestedMinutes!=null)?rows.reduce((n,r)=>n+r.requestedMinutes!,0):null,
    reviewed:rows.reduce((n,r)=>n+(r.reviewedMinutes??0),0),
    awaiting:rows.filter(r=>['Submitted','PendingGM'].includes(r.status)&&r.reviewedMinutes==null).length,
    bod:rows.filter(r=>r.status==='PendingBOD').length,
  };
}
