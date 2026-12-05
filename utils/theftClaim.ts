export const peso=(amount:number)=>'₱'+new Intl.NumberFormat('en-PH').format(amount);
export const manilaTime=(date:string)=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(date));
export const reviewStatuses={received:'Received',under_review:'Under review',needs_info:'More proof requested',unconfirmed:'Unable to confirm',confirmed:'Theft confirmed'};
export type ReviewStatus=keyof typeof reviewStatuses;
export type Priority='pending'|'earlier_confirmed'|'checking_priority'|'first_confirmed';
export const priorityText:Record<Priority,string>={
  pending:'',earlier_confirmed:'An earlier qualifying report for this incident has the reward.',
  checking_priority:'BOD is reviewing an earlier report for this incident before deciding reward priority.',
  first_confirmed:'This is the first qualifying report for this incident. Reward approval is the next step.'
};
export type ClaimMessage={id:string;kind:'question'|'reply'|'confirm'|'unconfirmed';body:string;time:string;has_photo:boolean};
export type ClaimData={unit_name:string;received_at:string;location:string;timing:'live'|'earlier';status:ReviewStatus;amount:number;priority:Priority;messages:ClaimMessage[]};
