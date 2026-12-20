import React from 'react';
import type { Offer, OfferBuilderDetails } from '../../types';
import { annualPay, offerProjection, peso, type Forecast } from './model';

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export function OfferPay({
  offer,
  details,
  color = '#6d28d9',
}: {
  offer: Partial<Offer>;
  details: OfferBuilderDetails;
  color?: string;
}) {
  const p = offerProjection(offer, details);
  if (!p) return null;
  return (
    <section
      className="my-4 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900"
      style={{ breakInside: 'avoid' }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-4 bg-[#0b1935] p-5 text-white sm:p-7"
        style={{ backgroundImage: 'linear-gradient(110deg,#0b1935 38%,' + color + '60)' }}
      >
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-violet-200">
            Full-year gross estimate at this rate
          </p>
          <p className="my-1 break-words text-3xl font-black tracking-tight sm:text-5xl">{peso(p.annual)}</p>
          <p className="font-bold text-amber-300">Includes {peso(p.eligible)} in 13th-month pay</p>
        </div>
        {!p.fixed && (
          <div aria-hidden="true" className="relative hidden h-32 w-32 items-center justify-center sm:flex">
            <svg viewBox="0 0 110 110" className="absolute inset-0">
              {Array.from({ length: 13 }, (_, i) => (
                <circle
                  key={i}
                  cx="55"
                  cy="55"
                  r="48"
                  pathLength="130"
                  stroke={i === 12 ? '#ffc24f' : '#ae98ff'}
                  strokeWidth="11"
                  strokeDasharray="9.1 120.9"
                  fill="none"
                  transform={'rotate(' + (-89 + (360 * i) / 13) + ' 55 55)'}
                />
              ))}
            </svg>
            <b className="text-2xl">12 + 1</b>
          </div>
        )}
      </div>
      <div className="space-y-3 p-5 text-sm">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            [p.confirmed ? 'Monthly basic pay' : 'Assumed monthly basic', p.basic],
            ['13th month · separately', p.eligible],
            ['Monthly average', p.average],
          ].map(([k, v]) => (
            <div key={k}>
              <p className="text-slate-600">{k}</p>
              <b className="break-words text-xl">{peso(Number(v))}</b>
            </div>
          ))}
        </div>
        <p className="rounded-xl bg-violet-50 p-3 text-violet-950">
          {peso(p.regular)} for 12 months
          {p.fixed > 0 ? ' including ' + peso(p.fixed) + ' in monthly guaranteed allowances' : ''} +{' '}
          {peso(p.eligible)} paid separately. The monthly average is before deductions.
        </p>
        <p className="text-xs text-slate-600">{p.note}</p>
      </div>
    </section>
  );
}
export function YearBlocks({ p }: { p: Forecast }) {
  return (
    <div className="my-4 rounded-2xl border border-violet-200 bg-white p-4 text-slate-900">
      <h3 className="text-lg font-bold">Your pay, month by month</h3>
      <p className="mb-3 text-sm text-slate-600">
        Full-year illustration at the current rate{p.daily ? ' using ' + p.days + ' paid days per year' : ''}.
      </p>
      <div
        className="grid grid-cols-6 items-end gap-1 md:grid-cols-[repeat(13,minmax(0,1fr))]"
        aria-hidden="true"
      >
        {[...months, '13th'].map((m, i) => (
          <div
            key={m}
            className={
              'flex min-w-0 flex-col justify-between rounded-md p-1 text-center text-xs font-bold ' +
              (i === 12
                ? 'col-span-6 bg-amber-100 text-amber-900 md:col-span-1'
                : 'bg-violet-50 text-violet-800')
            }
          >
            {m}
            <div className="mt-1 flex h-8 items-end">
              <div
                className={'w-full rounded ' + (i === 12 ? 'bg-amber-400' : 'bg-violet-600')}
                style={{ height: (i === 12 ? (p.eligible / (p.basic + p.fixed)) * 100 : 100) + '%' }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 divide-y text-sm">
        {[
          ['12 months of regular cash pay', p.regular],
          ['Estimated 13th month · paid separately', p.eligible],
          ['Estimated gross for a full year', p.annual],
          ['Monthly average including 13th month', p.average],
        ].map(([name, value]) => (
          <div key={name} className="flex flex-wrap justify-between gap-1 py-2">
            <span>{name}</span>
            <strong className="text-violet-800">{peso(Number(value))}</strong>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-600">
        {p.review ? 'If covered. HR must confirm the eligible pay base. ' : ''}Actual 13th-month pay depends
        on eligible basic earnings. The average includes the separate payment and does not change your basic
        rate.
      </p>
    </div>
  );
}
export function PayChange({ from, to }: { from: number; to: number }) {
  if (!(from > 0 && to > 0 && from !== to)) return null;
  const a = annualPay(from),
    b = annualPay(to);
  return (
    <div className="rounded-xl bg-violet-50 p-4 text-sm text-violet-950">
      <b>Full-year basic including 13th month if covered</b>
      <p>
        {peso(a.annual)} → {peso(b.annual)} · {b.annual > a.annual ? '+' : ''}
        {peso(b.annual - a.annual)} per year
      </p>
      <p>Assumes 12 full paid months at each rate. Allowances excluded.</p>
    </div>
  );
}
