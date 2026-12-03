/** The existing payroll schedule uses the 5th and 20th of each month. */
export function validateLoanStartDate(value:string, issuedOn?:string) {
  const parsed=new Date(value+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)
    throw new Error('Enter a valid deduction start date in YYYY-MM-DD format.');
  if(!['05','20'].includes(value.slice(-2)))
    throw new Error('Choose a deduction start date on the 5th or 20th, in any month or year.');
  if(issuedOn&&value<issuedOn)throw new Error('Deduction start date cannot be before the original loan date.');
  return value;
}

export function loanStartDate(row:Record<string,string>) {
  const start=(row.deduction_start_date||'').trim();
  const legacy=(row.release_date||'').trim();
  if(start&&legacy&&start!==legacy)
    throw new Error('deduction_start_date and release_date differ. Keep only the intended deduction start date.');
  return validateLoanStartDate(start||legacy,row.original_date);
}
