import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { supabase } from '../../services/supabaseClient';
import { Role } from '../../types';

type ReviewRow = {
  packageId: string;
  employeeId: string;
  employeeName: string;
  employeeStatus: string;
  effectiveFrom: string;
  version: number;
  missing: string[];
  canEdit: boolean;
  historical: boolean;
};

// Live, permission-scoped review queue; no individual reminder rows to duplicate.
export function usePayPackageReadinessAction() {
  const { user } = useAuth();
  const eligible = user?.role === Role.HRManager || user?.role === Role.Admin;
  const [result, setResult] = useState<{ owner?: string; rows: ReviewRow[]; error: boolean }>({ rows: [], error: false });
  useEffect(() => {
    let active = true;
    let generation = 0;
    setResult({ owner: user?.id, rows: [], error: false });
    if (!eligible || !user?.id) return;
    const load = async () => {
      const request = ++generation;
      const { data, error } = await supabase.rpc('get_hr_pay_package_review_queue');
      if (!active || request !== generation) return;
      setResult({ owner: user.id, rows: !error && Array.isArray(data) ? data : [], error: Boolean(error) });
    };
    void load();
    window.addEventListener('focus', load);
    const timer = window.setInterval(load, 60_000);
    return () => { active = false; window.removeEventListener('focus', load); window.clearInterval(timer); };
  }, [eligible, user?.id]);
  if (!eligible || result.owner !== user?.id || (!result.rows.length && !result.error)) return null;
  const rows = result.rows;
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-amber-950 dark:text-amber-100">Complete payroll tax and benefit classifications</h3>
          <p className="mt-1 text-sm text-amber-900 dark:text-amber-200">
            {result.error ? 'Unable to load the review queue. It will retry automatically.' : 'Review the missing classifications before processing the next payroll. Record verified corrections through the normal approval workflow.'}
          </p>
        </div>
        {!result.error && <span className="rounded-full bg-amber-200 px-3 py-1 text-sm font-bold text-amber-950">{rows.length} packages</span>}
      </div>
      {!result.error && <details className="mt-3">
        <summary className="cursor-pointer font-semibold text-amber-900 dark:text-amber-100">View packages and required corrections</summary>
        <ul className="mt-3 max-h-[32rem] space-y-2 overflow-y-auto">
          {rows.map(row => <li key={row.packageId} className="rounded-lg border border-amber-200 bg-white p-3 dark:border-slate-600 dark:bg-slate-800">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{row.employeeName}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">Effective {row.effectiveFrom} · Version {row.version}{row.historical ? ' · Historical package' : ''}{row.employeeStatus.toLowerCase() !== 'active' ? ' · ' + row.employeeStatus : ''}</p>
              </div>
              <Link className="rounded-lg px-3 py-2 text-sm font-semibold text-indigo-700 underline dark:text-indigo-300" to={'/payroll/pay-packages?employee=' + encodeURIComponent(row.employeeId) + '&view=review'}>
                {row.canEdit ? 'Review package' : 'View / refer to reviewer'}
              </Link>
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-200">
              {row.missing.map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          </li>)}
        </ul>
      </details>}
    </section>
  );
}
