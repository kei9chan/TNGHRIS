export const theftReportPath = (unit?: string | null) =>
  '/report-theft/' + (unit ? '?unit=' + encodeURIComponent(unit) : '');
export const peso=(amount:number)=>'₱'+new Intl.NumberFormat('en-PH').format(amount);
export const manilaTime=(date:string)=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(date));
export type TheftIncidentType = 'theft' | 'food_drink';
export const foodDrinkLabel = 'Eating or drinking without permission';
export const incidentLabel = (kind?: TheftIncidentType) => kind === 'food_drink' ? foodDrinkLabel : 'Theft of stock or property';
export const reviewStatuses={received:'Received',under_review:'Under review',needs_info:'More proof requested',unconfirmed:'Unable to confirm',confirmed:'Theft confirmed'};
export type ReviewStatus=keyof typeof reviewStatuses;
export const reviewStatusLabel = (status: ReviewStatus, kind?: TheftIncidentType) =>
  status === 'confirmed' && kind === 'food_drink' ? 'Unauthorized eating or drinking confirmed' : reviewStatuses[status];
export type Priority='pending'|'earlier_confirmed'|'checking_priority'|'first_confirmed';
export const priorityText:Record<Priority,string>={
  pending:'',earlier_confirmed:'An earlier qualifying report for this incident has the reward.',
  checking_priority:'BOD is reviewing an earlier report for this incident before deciding reward priority.',
  first_confirmed:'This is the first qualifying report for this incident. Reward approval is the next step.'
};
export type ClaimMessage={id:string;kind:'question'|'reply'|'confirm'|'unconfirmed';body:string;time:string;has_photo:boolean};
export const rewardTimingLabel = (timing:string, caught?:boolean|null) => caught === true ? 'Caught in the act' : caught === false || timing === 'earlier' ? 'Past incident' : 'Reported while happening';
export type ClaimData={caught_in_act?:boolean|null;live_offer?:number|null;past_offer?:number|null;incident_type:TheftIncidentType;unit_name:string;received_at:string;location:string;timing:'live'|'earlier';status:ReviewStatus;amount:number;priority:Priority;payout?:ClaimPayout|null;messages:ClaimMessage[]};

export const payoutLabels={
  awaiting_approval:'Awaiting reward approval',awaiting_recipient:'Reward approved · GCash number needed',
  ready:'GCash recipient saved',processing:'Payment in progress',paid:'Paid',on_hold:'Reward approval under review',
  awarded_elsewhere:'Reward paid on another report',incident_reserved:'Another report has the reward approval',
  in_review:'Reward returned for review'
};
export type PayoutState=keyof typeof payoutLabels;
export type ClaimPayout={state:PayoutState;version?:number;amount?:number;last_four?:string;approved_at?:string;recipient_at?:string;started_at?:string;paid_at?:string;reference?:string};

export function normalizeGcash(value:unknown):string|null {
  if(typeof value!=='string'||value.length>32)return null;
  const digits=value.trim().replace(/[\s()-]/g,'').replace(/^\+?63(?=9)/,'0');
  const local=/^9\d{9}$/.test(digits)?'0'+digits:digits;
  return /^09\d{9}$/.test(local)?local:null;
}
