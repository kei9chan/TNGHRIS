import React from 'react';
import {buttonClass} from '../operations/ui';

const loanColumns: [string,string][] = [
  [
    "employee_id",
    "Employee code from HRIS. Keep leading zeros."
  ],
  [
    "type",
    "Use existing_loan or previous_debt with a loan description in name. Lists using Company Loan, SSS Salary/Calamity/Emergency Loan, or HDMF/Pag-IBIG Salary/Calamity Loan may put the employee’s name in name."
  ],
  [
    "name",
    "Loan description for template records. For the named company or government loan types, enter the employee name for matching."
  ],
  [
    "original_amount",
    "Original amount issued, in pesos."
  ],
  [
    "current_balance",
    "Remaining balance on the balance_as_of date."
  ],
  [
    "amount_paid",
    "Total already paid. This plus current_balance must equal original_amount."
  ],
  [
    "installments_paid",
    "Number of installments already paid. Use 0 if none."
  ],
  [
    "repayment_option",
    "fixed_per_cutoff, fixed_per_month, remaining_cutoffs, or remaining_months."
  ],
  [
    "deduction_amount",
    "Positive deduction amount. For fixed_per_month, enter the monthly amount. For remaining-term plans, enter the expected regular amount; HRIS calculates the schedule from the balance and term."
  ],
  [
    "remaining_term",
    "Remaining cutoffs or months for a remaining-term plan. Enter 1 for a fixed-amount plan."
  ],
  [
    "deduction_start_date",
    "First authorized deduction date (YYYY-MM-DD), on the 5th or 20th. Choose any future month/year for deferred loans, e.g. 2027-06-05. This is separate from the original loan date. Older CSVs with release_date are still accepted; if both columns are filled, they must match."
  ],
  [
    "original_date",
    "Date the original loan was issued."
  ],
  [
    "authority_reference",
    "Reference for the original loan or deduction authority."
  ],
  [
    "signed_date",
    "Date the original authority was signed."
  ],
  [
    "notes",
    "Reason for the loan and any transfer notes."
  ],
  [
    "balance_as_of",
    "Date the imported remaining balance is correct as of."
  ],
  [
    "last_deduction_date",
    "Optional. Date of the last actual deduction before transfer."
  ],
  [
    "last_deduction_amount",
    "Optional. Amount of that deduction. Fill both last-deduction fields together, or leave both blank."
  ]
];
loanColumns.push(
  ['payroll_employer','Optional registered employer. Enter ATHOUSANDCONCEPTS INC. for The Dessert Museum. Leave blank if unconfirmed.'],
  ['creditor','Legal name of the actual lender. Leave blank if unconfirmed. SSS and Pag-IBIG loans retain their agency creditor. Imports never certify a company loan.'],
);
const deductionColumns: [string,string][] = [
  [
    "loan_reference",
    "HRIS loan reference shown in Company overview, such as LD-XXXXXXXXXX."
  ],
  [
    "payment_date",
    "Date the deduction actually occurred, on or after both the deduction start date and the loan balance-as-of date. Future payments cannot be recorded as actual deductions."
  ],
  [
    "amount",
    "Actual amount deducted, in pesos, within the remaining balance."
  ],
  [
    "reference",
    "Unique payroll or payment reference for this loan deduction."
  ],
  [
    "proof_url",
    "HTTPS link to the payroll register, payslip or payment evidence reviewers can open."
  ],
  [
    "notes",
    "Optional explanation for the deduction."
  ]
];

export default function LoanImportTemplate({kind}:{kind:'loans'|'deductions'}) {
  const loans = kind==='loans';
  const columns = loans?loanColumns:deductionColumns;
  return <div className="my-3 space-y-2">
    <a className={buttonClass+' inline-flex items-center'} href={loans?'/templates/loans-import.csv':'/templates/loan-manual-deductions.csv'} download>
      {loans?'Download loan import template (CSV)':'Download deduction template (CSV)'}
    </a>
    <p className="text-sm text-slate-600 dark:text-slate-300">Open in Excel or Google Sheets, keep the header row, and add one record per row. Save as CSV UTF-8. {loans?'Use YYYY-MM-DD dates. Excel-formatted peso amounts are accepted. Blank or dash amounts are flagged for review.':'Use YYYY-MM-DD dates and amounts without ₱ signs or thousands separators.'}</p>
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">How to fill in the template</summary>
      <p className="my-2">{loans?'Match employees across the business units you manage or limit the preview to the selected unit. Check flagged identities before saving. Complete missing details under Needs correction, then attach supporting evidence and submit for the usual approvals.':'Use approved loans. Include one actual deduction per loan per date. Each row goes through Jed, Lenny Rose and Regine.'}</p>
      <div className="overflow-x-auto"><table className="w-full text-left">
        <thead><tr><th className="p-2">Column</th><th className="p-2">What to enter</th></tr></thead>
        <tbody>{columns.map(([column,help])=><tr key={column} className="border-t dark:border-slate-700">
          <th scope="row" className="p-2 align-top font-mono font-medium">{column}</th><td className="p-2">{help}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </div>;
}

