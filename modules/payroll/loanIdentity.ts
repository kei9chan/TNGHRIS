export const atc='ATHOUSANDCONCEPTS INC.';
export const dessert='The Dessert Museum';
export const bakebe='BAKEBEPH INC.';
export const entities=[
  {name:atc,registration:'CS201736039'},
  {name:bakebe,registration:'CS202000965'},
];

export type Entity={name:string;registration?:string};
export type LoanIdentity={
  employer:Entity|null;creditor:Entity|null;tradeName:string|null;revision:number;
  company:boolean;verified:boolean;canEdit:boolean;canSign:boolean;blocked:boolean;
  signedWithParties:boolean;issues:string[];
};
export type PartyFields={employer?:string;creditor?:string};
type LoanRow={
  employeeName:string;record_number:string;businessUnit:string;debt_source:string;
  current_balance:string;status:string;identity?:LoanIdentity;
};

// Display only. Keep the scope ID used by payroll, imports and approval routing.
export function loanUnitName(unit:string=''){
  const name=unit.trim();
  if(/^(?:TNG(?:\s*\(?Corp(?:oration|orate)?\.?\)?(?:\s+Office)?)?|HQ|ATHOUSANDCONCEPTS,? INC\.?)$/i.test(name))return atc;
  if(/^(?:The Dessert Museum|TDM)$/i.test(name))return atc+' · Trade name '+dessert;
  return name;
}
export function suggestedEmployer(unit:string){
  const label=loanUnitName(unit);
  return label===atc||label===loanUnitName(dessert)?atc:/^Bakebe( |$)/i.test(label)?bakebe:'';
}
export function agencyName(source:string=''){
  if(/^SSS (salary|calamity|emergency) loan$/i.test(source.trim()))return 'Social Security System';
  if(/^(HDMF|Pag[- ]?IBIG) (salary|calamity|emergency) loan$/i.test(source.trim()))return 'Home Development Mutual Fund (Pag-IBIG Fund)';
  return '';
}
export function registeredName(name:string=''){
  const key=(value:string)=>value.toUpperCase().replace(/[\s.,]/g,'');
  return entities.find(e=>key(e.name)===key(name))?.name||'';
}
export function loanBlocked(row:{debt_kind:string;debt_source:string;identity?:LoanIdentity}){
  return ['existing_loan','previous_debt'].includes(row.debt_kind)&&!agencyName(row.debt_source)&&row.identity?.blocked!==false;
}
export function partyCsv(rows:LoanRow[]){
  const fields=['loan_reference','employee','unit','payroll_employer','employer_sec','trade_name','creditor','creditor_sec','loan_source','current_balance','approval','party_review','signed_with_parties'];
  const quote=(v:string|number|undefined|null)=>{
    const text=String(v??'');
    return '"'+(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)?"'":'')+text.replace(/"/g,'""')+'"';
  };
  return '\uFEFF'+[fields,...rows.map(row=>{
    const info=row.identity;
    return [row.record_number,row.employeeName,loanUnitName(row.businessUnit),info?.employer?.name,
      info?.employer?.registration,info?.tradeName,info?.creditor?.name||agencyName(row.debt_source),
      info?.creditor?.registration,row.debt_source,row.current_balance,row.status,
      info?.verified?'Verified':'Requires review',info?.signedWithParties?'Yes':'No'];
  })].map(cells=>cells.map(quote).join(',')).join('\r\n');
}
export function exportLoanParties(rows:LoanRow[]){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([partyCsv(rows)],{type:'text/csv;charset=utf-8'}));
  link.download='loan-register.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
