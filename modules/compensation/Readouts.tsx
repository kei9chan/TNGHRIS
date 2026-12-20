import React, { useEffect, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { supabase } from '../../services/supabaseClient';
import { peso, cents, type Personal, type CostRow } from './model';
import { YearBlocks } from './PayVisuals';

const box = 'my-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-900';
const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
function useReport<T>(name: string, args: Record<string, unknown>, enabled: boolean) {
  const { user } = useAuth();
  const id = user?.id;
  const params = JSON.stringify(args);
  const key = JSON.stringify([id, name, params]);
  const [result, set] = useState<{ key: string; data: T | null }>();
  useEffect(() => {
    if (!id || !enabled) return;
    let live = true;
    async function read() {
      try {
        const { data, error } = await supabase.rpc(name, JSON.parse(params));
        if (live) set({ key, data: error ? null : data });
      } catch {
        if (live) set({ key, data: null });
      }
    }
    void read();
    return () => {
      live = false;
    };
  }, [id, enabled, key, name, params]);
  return enabled && result?.key === key ? result.data : undefined;
}
const plannedDays = (s: string) => (/^[1-9]\d{0,2}$/.test(s) && Number(s) <= 366 ? Number(s) : null);
function Days({ days, set }: { days: string; set: (s: string) => void }) {
  return (
    <label className="my-2 block text-xs">
      Planned paid days per year for daily rates (optional, 1–366)
      <input
        className={control + ' ml-2 w-24'}
        type="number"
        min="1"
        max="366"
        value={days}
        onChange={(e) => set(e.target.value)}
      />
      {days && !plannedDays(days) && <span role="alert"> Enter a whole number from 1 to 366.</span>}
    </label>
  );
}
export function ProfilePay() {
  const [days, set] = useState('');
  const data = useReport<Personal>('tng_my_pay', { p_days: plannedDays(days) }, true);
  if (!data) return data === null ? <p className="text-sm">Annual estimate unavailable.</p> : null;
  return (
    <div>
      {(data.forecast?.daily || data.reason?.startsWith('Daily')) && <Days days={days} set={set} />}
      {data.forecast ? <YearBlocks p={data.forecast} /> : <p className="my-2 text-sm">{data.reason}</p>}
    </div>
  );
}

export function TrackerDetails({ data }: { data: Personal }) {
  const h = data.history,
    p = data.forecast;
  const excluded = p?.eligible === 0;
  if (excluded)
    return (
      <p>
        13th-month pay is marked excluded in your current package. Contact HR to review coverage or past
        earnings.
      </p>
    );
  return (
    <div className="mt-3 space-y-3">
      <div className="rounded-xl bg-emerald-50 p-4 text-emerald-950">
        <div className="flex flex-wrap justify-between gap-3">
          <div>
            <p>Estimated from released pay</p>
            <b className="text-2xl">{peso(h.earned)}</b>
          </div>
          <div>
            <p>Full year at this rate</p>
            <b className="text-2xl">{peso(p?.eligible)}</b>
          </div>
        </div>
        <div className="my-4 grid grid-cols-6 gap-1 text-center text-xs sm:grid-cols-12">
          {'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').map((m, i) => (
            <span key={m}>
              <span
                aria-hidden="true"
                className={
                  'mb-1 block h-3 rounded ' +
                  (h.periods.includes(i + 1) ? 'bg-emerald-700' : 'bg-emerald-100')
                }
              />
              {m}
              {h.periods.includes(i + 1) && <span className="sr-only"> released</span>}
            </span>
          ))}
        </div>
        {h.basic != null ? (
          <p>
            {peso(h.basic)} in eligible earnings ÷ 12. Latest regular cutoff added <b>{peso(h.latest)}</b>.
          </p>
        ) : (
          <p>
            No eligible basic earnings found in released payslips for {data.asOf.slice(0, 4)}. An estimate
            will appear when payroll is released.
          </p>
        )}
      </div>
      <p className="text-xs">
        Highlighted months have at least one released cutoff through {h.through || data.asOf}. Only available
        payroll records are included. This estimate is separate from take-home pay.
      </p>
      {h.earned != null && !h.review && (
        <p>
          Confirmed 13th-month payments in HRIS <b>{peso(h.paid)}</b> · Estimated remaining{' '}
          <b>{peso(Math.max(0, cents(h.earned - h.paid)))}</b>
        </p>
      )}
      {p ? (
        <p>
          Estimated gross for 12 full months <b>{peso(p.annual)}</b> · monthly average{' '}
          <b>{peso(p.average)}</b>
        </p>
      ) : (
        <p>{data.reason}</p>
      )}
      <p className="text-xs text-slate-600">
        Subject to eligibility and actual basic pay.{' '}
        {h.review || p?.review ? 'HR must verify the eligible pay base. ' : ''}Outside payments and unverified
        corrections require reconciliation.
      </p>
    </div>
  );
}
export function PayTracker({ cutoff, compact = false }: { cutoff?: string; compact?: boolean }) {
  const [open, set] = useState(!compact);
  const data = useReport<Personal>('tng_my_pay', { p_cutoff: cutoff || null }, open);
  return (
    <details className={box + ' print:hidden'} open={open} onToggle={(e) => set(e.currentTarget.open)}>
      <summary className="cursor-pointer font-bold text-emerald-800">
        Your 13th-month pay so far · {cutoff?.slice(0, 4) || 'This year'}
      </summary>
      {open &&
        (data ? (
          <TrackerDetails data={data} />
        ) : (
          <p role="status">
            {data === null
              ? 'Estimate unavailable. Your payslips are unchanged.'
              : 'Loading released earnings…'}
          </p>
        ))}
    </details>
  );
}

export function CostDetail({ row: r }: { row: CostRow }) {
  const b = r.budget,
    p = r.forecast,
    h = r.history;
  const items: [string, number][] =
    b && p
      ? [
          ['Regular cash', p.regular / 12],
          ['13th-month provision', p.eligible / 12],
          ['SSS + MPF + EC', b.sss],
          ['PhilHealth', b.phil],
          ['Pag-IBIG', b.pag],
          ['Recorded monthly employer benefits and covered shares', b.benefits],
        ]
      : [];
  return (
    <div className="space-y-3 py-3">
      <h4 className="font-bold">Actual payroll cost · released records</h4>
      {h.cost != null ? (
        <div>
          Through {h.through} · Gross {peso(h.gross)} + employer charges {peso(h.employer)} ={' '}
          <b>{peso(h.cost)}</b>
          <p className="mt-1 text-xs">
            Includes released special pay. Earned 13th-month estimate {peso(h.earned)} · confirmed payments{' '}
            {peso(h.paid)}. Provisions are excluded from actuals.
          </p>
        </div>
      ) : (
        <p className="text-slate-600">
          {h.count ? 'Incomplete payroll amounts.' : 'No live payslips released this year.'}
        </p>
      )}
      {p && <YearBlocks p={p} />}
      {b && p ? (
        <>
          <h4 className="font-bold">Monthly budget · employer shares only</h4>
          <dl className="divide-y">
            {items.map(([name, n]) => (
              <div key={name} className="flex flex-wrap justify-between gap-2 py-1">
                <dt>{name}</dt>
                <dd>{peso(cents(n))}</dd>
              </div>
            ))}
          </dl>
          <div className="rounded-xl bg-slate-900 p-4 text-white">
            Monthly average <b>{peso(b.monthly)}</b> · Annual estimate <b>{peso(b.annual)}</b>
          </div>
          <p className="text-xs">
            {b.partial ? 'Partial estimate. ' : ''}Uses the 2026 contribution schedule and two cutoffs per
            month. Assumes standard coverage on reviewed bases or basic pay where unconfirmed. Excludes
            unrecorded benefits, variable costs and reimbursements.
          </p>
        </>
      ) : (
        <p>{r.reason || 'No verified contribution schedule for this year.'}</p>
      )}
    </div>
  );
}
export function EmployerCosts({ employee }: { employee?: string }) {
  const [open, set] = useState(false);
  const [days, setDays] = useState(''),
    [unit, select] = useState(''),
    [query, search] = useState('');
  const access = useReport<boolean>('tng_can_view_costs', { p_employee: employee || null }, true);
  const rows = useReport<CostRow[]>(
    'tng_employer_costs',
    { p_employee: employee || null, p_days: plannedDays(days) },
    !!access && open,
  );
  if (!access) return null;
  const shown = (rows || []).filter(
    (r) => (!unit || r.unit === unit) && (r.name || 'Employee').toLowerCase().includes(query.toLowerCase()),
  );
  const actual = shown.flatMap((r) => (r.history.cost == null ? [] : [r.history.cost]));
  const planned = shown.flatMap((r) => (r.budget ? [r.budget.annual] : []));
  const total = (values: number[]) => (values.length ? peso(cents(values.reduce((a, b) => a + b, 0))) : '—');
  return (
    <details className={box + ' print:hidden'} open={open} onToggle={(e) => set(e.currentTarget.open)}>
      <summary className="cursor-pointer font-bold text-violet-800">Employer cost · management only</summary>
      {open && (
        <div className="mt-3">
          <p>
            Current approved employee packages in your payroll scope. Actuals include released gross and
            employer charges for this calendar year. Forecasts use 12 full months at current rates.
          </p>
          <Days days={days} set={setDays} />
          {!rows ? (
            <p role="status">{rows === null ? 'Cost report unavailable.' : 'Loading costs…'}</p>
          ) : (
            <>
              {!employee && (
                <>
                  <div className="my-3 flex flex-wrap gap-3">
                    <select
                      aria-label="Business unit"
                      className={control + ' max-w-full'}
                      value={unit}
                      onChange={(e) => select(e.target.value)}
                    >
                      <option value="">All authorized business units</option>
                      {[...new Set(rows.map((r) => r.unit))].sort().map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                    <input
                      type="search"
                      className={control + ' max-w-full'}
                      placeholder="Filter by employee"
                      aria-label="Employee"
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </div>
                  <div className="my-4 grid gap-3 sm:grid-cols-2">
                    {[
                      ['Released payroll YTD', actual],
                      ['Annual budget estimate', planned],
                    ].map(([title, values]: [string, number[]]) => (
                      <div key={title} className="rounded-xl bg-slate-900 p-4 text-white">
                        {title}
                        <b className="block break-words text-2xl">{total(values)}</b>
                        {values.length} of {shown.length} people included
                      </div>
                    ))}
                  </div>
                  <p className="mb-2 text-xs">
                    Partial totals for the filtered list. Unavailable figures are excluded. Open a row for
                    coverage and assumptions.
                  </p>
                </>
              )}
              {!shown.length && <p>No matching packages.</p>}
              {shown.map((r) =>
                employee ? (
                  <div key={r.id}>
                    <CostDetail row={r} />
                  </div>
                ) : (
                  <details className="border-t py-3" key={r.id}>
                    <summary className="cursor-pointer">
                      <b>{r.name}</b> · {r.unit} · Actual {peso(r.history.cost)} · Annual estimate{' '}
                      {peso(r.budget?.annual)}
                    </summary>
                    <CostDetail row={r} />
                  </details>
                ),
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}
