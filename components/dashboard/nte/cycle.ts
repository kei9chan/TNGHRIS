export type CycleEvent = {at:string; kind:string; reason?:string; target?:string; track?:string; checks?:string[]; due?:string; mine:boolean}
export type Cycle = {
  notice:string; reported?:string; original?:string; effective?:string; revision:number
  events:CycleEvent[]; pending?:number; requested?:string; can_decide:boolean; step_key:string
  evidence:boolean; coded:boolean; open_question:boolean; review_fields:number; signed:boolean; approved:boolean
  special?:string; route:string; flags:string[]; handler?:string
}
export const dayDiff=(from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/86400000)
export const plus=(s:string,n:number)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10)

// Calendar target and working-day reminder cadence are deliberately independent.
export function timing(x:Pick<Cycle,'reported'|'effective'|'special'|'route'|'pending'>,today:string,holidays:string[]){
  const valid=x.reported && x.reported<=today && !!x.effective
  const age=valid?dayDiff(x.reported!,today):undefined
  const left=valid?dayDiff(today,x.effective!):undefined
  const urgent=!!x.special||x.route==='Urgent review'
  const weekly=new Date(today).getUTCDay()===1
  const alerts:string[]=[]
  if(urgent) alerts.push('Immediate special review')
  if(x.pending) alerts.push('Extension awaiting independent review')
  if(left===3) alerts.push('Three days left')
  if(left===0) alerts.push('Due today')
  if(left!=null&&left<0){
    const weekdays=(start:string,end:string)=>{
      const span=dayDiff(start,end)
      let n=Math.floor(span/7)*5
      for(let i=0;i<span%7;i++) if(![0,6].includes(new Date(plus(end,-i)).getUTCDay())) n++
      return n-holidays.filter(h=>h>start&&h<=end&&![0,6].includes(new Date(h).getUTCDay())).length
    }
    const work=weekdays(x.effective!,today)
    if(left===-1)alerts.push('Management escalation')
    else if(work>0 && work%3===0 && weekdays(plus(today,-1),today))alerts.push('Overdue follow-up')
  }
  if(age===61)alerts.push('Senior review')
  if(age===91)alerts.push('Executive review')
  if(weekly)alerts.push('Weekly digest')
  const status=urgent?'Urgent':age==null?'Check dates':age>90?'Executive review':age>60?'Senior review':
    left!<0?'Overdue':left===0?'Due today':left!<=3?'Due soon':age>30?'Extended':age>=16?'Follow up':'On track'
  return {age,left,status,urgent,alerts}
}

export const checklist={
 assignment:'Correct employer, duty and reviewer confirmed',
 policy:'Rule in force and proof of communication checked',
 service:'Service proof and actual response period verified',
 evidence:'Original exhibits, contrary evidence and custody checked',
 response:'Explanation or documented non-response reviewed',
 hearing:'Hearing requirements and requests addressed',
 findings:'Findings address each charge and defense',
 review:'Independent review and decision authority verified'
}
