import type { PayComponent, Treatment } from './payPackages';

export const benefitFields = [
  ['sss', 'SSS base'], ['philhealth', 'PhilHealth base'],
  ['pagibig', 'Pag-IBIG base'], ['thirteenthMonth', '13th-month base'],
  ['proration', 'Proration'],
] as const;

// Keep the tax classification consumed by the payroll engine consistent with
// the selected treatment. A reimbursement still requires the receipt workflow.
export const componentTaxCode = (value?: string) =>
  value === 'taxable' ? 'included' :
  value === 'non_taxable' || value === 'reimbursable' ? 'excluded' : 'unreviewed';

export function componentReadiness(c: PayComponent, index = 0): string[] {
  const label = c.name?.trim() || `Component ${index + 1}`;
  const errors: string[] = [];
  const tax = componentTaxCode(c.taxTreatment);
  if (tax === 'unreviewed') errors.push(`${label}: choose income tax treatment.`);
  if (tax === 'excluded' && !c.policyRef?.trim() && !c.documentRef?.trim())
    errors.push(`${label}: enter the exemption or reimbursement policy reference.`);
  if ((c.category === 'de_minimis' || c.legacyField === 'deminimis') &&
      /^(existing hris )?de[ -]?minimis( benefits?)?$/i.test(label) && !c.description?.trim())
    errors.push(`${label}: specify the actual benefit in the name or explanation.`);
  if ((c.taxTreatment === 'reimbursable' && !(c.category === 'reimbursable_allowance' || c.legacyField === 'reimbursable')) || ((c.category === 'reimbursable_allowance' || c.legacyField === 'reimbursable') && !c.receiptRequired))
    errors.push(`${label}: reimbursement needs a reimbursable allowance and receipt rule.`);
  for (const [key, field] of benefitFields) {
    const valid = key === 'proration'
      ? c.recurrence === 'one_time' ? ['included','excluded','rule_defined'] : ['included','rule_defined']
      : ['included','excluded'];
    if (!valid.includes(c[key] || '')) errors.push(`${label}: choose ${field} treatment.`);
  }
  return errors;
}

export function basicTaxReadiness(t: Treatment): string[] {
  if (!['included','excluded','rule_defined'].includes(t.tax || '')) return ['Basic salary: choose income tax classification.'];
  if (t.tax === 'excluded' && !t.taxBasisRef?.trim()) return ['Basic salary: enter the documented income tax exemption basis.'];
  if (t.taxRequest === 'Custom - needs review' || (t.taxRequest === 'Exemption requested - evidence required' && t.tax !== 'excluded'))
    return ['Basic salary: resolve the pending tax request before submitting.'];
  return [];
}
