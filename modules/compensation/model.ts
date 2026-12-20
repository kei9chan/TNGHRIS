import type { Offer, OfferBuilderDetails } from '../../types';
import { offerMonthlyPackage } from '../../components/recruitment/offerCurrency';

export const peso = (n?: number | null) =>
  n == null || !Number.isFinite(n)
    ? '—'
    : new Intl.NumberFormat('en-PH', {
        style: 'currency',
        currency: 'PHP',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(n);
export const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function annualPay(basic: number, fixed = 0, eligible = basic) {
  const regular = cents((basic + fixed) * 12);
  return {
    basic,
    fixed,
    eligible,
    regular,
    annual: cents(regular + eligible),
    average: cents((regular + eligible) / 12),
  };
}

function dateParts(date?: Date) {
  if (!date || !Number.isFinite(new Date(date).getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(date));
  const field = (name: string) => Number(parts.find((p) => p.type === name)?.value);
  return { year: field('year'), month: field('month'), day: field('day') };
}
export function offerProjection(offer: Partial<Offer>, details: OfferBuilderDetails) {
  const pkg = offerMonthlyPackage(offer, details);
  const basic = Number(pkg.basic.value);
  if (
    details.compensationEntered === false ||
    !details.annualView ||
    details.annualView === 'off' ||
    !pkg.basic.specified ||
    !Number.isFinite(basic) ||
    basic <= 0
  )
    return null;
  // Only explicit guaranteed cash allowances. Benefit valuations are not wages.
  const fixed = cents(pkg.allowances.reduce((sum, a) => sum + Number(a.amount), 0));
  const pay = annualPay(basic, fixed);
  const start = dateParts(offer.startDate),
    end = dateParts(offer.employmentEndDate);
  const variable = [details.probationarySalary, details.regularizationSalary].some(
    (v) => v != null && Number(v) !== basic,
  );
  const confirmed = details.annualView === 'confirmed';
  let note = confirmed
    ? 'Based on eligible basic pay earned.'
    : 'Illustration only if the monthly amount is entirely eligible basic pay. HR must confirm coverage.';
  if (variable) note += ' Pay changes will affect the amount earned.';
  if (start && (start.month > 1 || start.day !== 1 || end)) {
    const through = end && end.year === start.year ? end.month : 12;
    const whole =
      start.day === 1 &&
      (!end ||
        end.year > start.year ||
        (end.year === start.year && end.day === new Date(Date.UTC(end.year, end.month, 0)).getUTCDate()));
    const months = through - start.month + 1;
    if (whole && !variable && months > 0 && months <= 12 && (!end || end.year >= start.year)) {
      const extra = cents((basic * months) / 12);
      note +=
        ' ' +
        start.year +
        ' estimate for ' +
        months +
        ' full paid months is ' +
        peso(cents((basic + fixed) * months + extra)) +
        ' including ' +
        peso(extra) +
        ' in 13th-month pay.';
    } else note += ' First-year pay depends on actual paid days and rates.';
  }
  return { ...pay, note, confirmed };
}
export function offerText(offer: Partial<Offer>, details: OfferBuilderDetails) {
  const p = offerProjection(offer, details);
  return p
    ? 'Full-year estimate at this rate: ' +
        peso(p.annual) +
        ' gross including ' +
        peso(p.eligible) +
        ' in 13th-month pay, paid separately. Monthly average ' +
        peso(p.average) +
        ' before deductions. ' +
        p.note
    : '';
}
export type Forecast = {
  basic: number;
  fixed: number;
  eligible: number;
  annual: number;
  average: number;
  regular: number;
  review: boolean;
  daily: boolean;
  days: number;
};
export type Summary = {
  count: number;
  periods: number[];
  through: string | null;
  basic: number | null;
  earned: number | null;
  paid: number;
  special: boolean;
  cost: number | null;
  gross: number | null;
  employer: number | null;
  review: boolean;
  latest: number | null;
};
export type Personal = { forecast: Forecast | null; history: Summary; asOf: string; reason: string };
export type CostRow = {
  id: string;
  name: string;
  unit: string;
  scope: string;
  history: Summary;
  forecast: Forecast | null;
  reason: string;
  budget: {
    sss: number;
    phil: number;
    pag: number;
    benefits: number;
    annual: number;
    monthly: number;
    partial: boolean;
  } | null;
};
