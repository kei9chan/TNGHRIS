import React from 'react';

export const borrowerDeclaration = 'I confirm that I am the registered owner of the HRIS account currently being used and that I am personally executing this acknowledgment. I have reviewed and understood the loan details, outstanding balance and repayment schedule stated above. I voluntarily acknowledge my outstanding obligation to the identified lender. I agree that my electronic signature constitutes my personal confirmation and acceptance of this acknowledgment.';

export function BorrowerDeclaration({employee,accepted,onChange,disabled}:{
  employee:string;accepted:boolean;onChange:(value:boolean)=>void;disabled?:boolean;
}){
  return <label className="block space-y-2 rounded-xl border border-indigo-300 p-4 text-sm leading-relaxed dark:border-indigo-700">
    <span className="block font-semibold">Personal declaration · Required</span>
    <span className="block break-words">Signing as {employee} with your current HRIS account</span>
    <span className="flex items-start gap-3">
      <input type="checkbox" required className="mt-1 h-4 w-4 shrink-0" checked={accepted}
        disabled={disabled} onChange={e=>onChange(e.target.checked)}/>
      <span>{borrowerDeclaration}</span>
    </span>
  </label>;
}

export function AcceptedDeclaration({text}:{text?:string}){
  return text?<section className="space-y-1 text-sm leading-relaxed">
    <h3 className="font-semibold">Personal declaration accepted with this signature</h3>
    <p>{text}</p>
  </section>:null;
}
