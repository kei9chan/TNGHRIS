// A review-only comparison. Never import the payroll engine or use these figures as inputs.
export type DraftFields=Record<string,string>;
export type Installment={date:string;cents:number};
const amount=(s:string)=>/^\d{1,12}(?:\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):null;
const day=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;

export function scheduleComparison(d:DraftFields){
  const opening=amount(d.opening),regular=amount(d.installment),n=Number(d.cutoffs);
  const rows:Installment[]=[];
  if(!opening||!regular||!day(d.first_date)||!/(05|20)$/.test(d.first_date)||
      !/^[1-9]\d{0,2}$/.test(d.cutoffs)||n>360)return rows;
  const final=opening-regular*(n-1);
  if(final<=0||Math.abs(final-regular)>n)return rows;
  const [year,month,date]=d.first_date.split('-').map(Number);
  for(let i=0;i<n;i++){
    const index=i+(date===20?1:0);
    const when=new Date(Date.UTC(year,month-1+Math.floor(index/2),index%2===0?5:20));
    if(when.getUTCFullYear()>9999)return [];
    rows.push({date:when.toISOString().slice(0,10),cents:i===n-1?final:regular});
  }
  return rows;
}

export function reviewIssues(d:DraftFields,today:string){
  const issues:string[]=[];
  const principal=amount(d.original),paid=amount(d.paid),opening=amount(d.opening);
  if(!d.employer||!d.creditor)issues.push('Identify the payroll employer and the lender separately.');
  if(!d.issued||!day(d.issued)||d.issued>today||!d.release?.trim()||!d.method?.trim())
    issues.push('Confirm the release date, method and proof of receipt.');
  if(!principal||paid===null||opening===null||principal-paid!==opening||!d.ledger?.trim())
    issues.push('Reconcile principal, payments and balance against a dated ledger.');
  if(!day(d.balance_as_of)||d.balance_as_of>today||d.issued>d.balance_as_of)
    issues.push('Check the balance date against the release and payments.');
  if(opening===0)issues.push('No balance remains. Do not prepare deductions.');
  else if(!scheduleComparison(d).length||d.first_date<=d.balance_as_of||d.first_date<today)
    issues.push('Check the next unpaid date, amount and number of remaining paydays against the agreement.');
  if(!d.agreement?.trim()||!d.reason?.trim()||!d.evidence?.trim())
    issues.push('Cite the agreement, explain each correction and list supporting evidence.');
  if(d.pending?.trim())issues.push('Resolve the outstanding items with HR, Finance and the employee.');
  return issues;
}
