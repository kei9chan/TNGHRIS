import React, { useState } from 'react';
import { supabase } from '../../services/supabaseClient';

type Company = { id: string; name: string; evidence: string };
type Unit = Company & { entity: string | null };
type Person = {
  id: string;
  name: string;
  number: string;
  unit_id: string;
  unit: string;
  department: string;
  branch: string;
  location: string;
  status: string;
  state: string;
  employer: string;
  payroll: string;
  mapped: string;
  baseline: string;
  rev: number;
};
type Authority = {
  id: string;
  entity: string;
  name: string;
  starts: string;
  ends: string;
  mandate: string;
  state: string;
  evidence: string;
  revocation?: string;
};
type Registry = {
  viewer: string;
  board: boolean;
  companies: Company[];
  units: Unit[];
  people: Person[];
  sites: { id: string; name: string; unit: string }[];
  authorities: Authority[];
};
type Entry = {
  event: string;
  evidence: string;
  actor: string;
  recorded: string;
  company: string;
  unit: string;
  department: string;
  site: string;
};
const field = 'block p-2 rounded-lg w-full min-w-0 text-sm bg-white text-slate-900 border border-slate-400';
const button =
  'min-h-10 px-3 py-2 rounded-lg text-sm font-semibold border border-indigo-400 text-indigo-800 dark:text-indigo-200 disabled:opacity-50';
const labels: Record<string, string> = {
  confirm: 'Confirm employer',
  flag: 'Flag for review',
  resolve: 'Clear review flag',
  location: 'Record work site',
  authorize: 'Record signing authority',
  revoke: 'Revoke authority',
  company: 'Register corporation',
  map: 'Map business unit',
};
async function registryRequest(action: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc('employer_registry', { action, args });
  if (error || !data) throw Error();
  return data;
}

export default function EmployerRegistry() {
  const [open, toggle] = useState(false);
  return (
    <section className="rounded-xl border border-slate-400/50 p-4 dark:text-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => toggle(!open)}
        className="w-full text-left flex justify-between items-center gap-2"
      >
        <span className="font-semibold">Legal employer registry</span>
        <span className="text-sm text-indigo-700 dark:text-indigo-300">{open ? 'Close' : 'Open registry'}</span>
      </button>
      {open && <RegistryPanel />}
    </section>
  );
}

function RegistryPanel() {
  const [data, setData] = useState<Registry>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, tell] = useState('');
  const [tab, choose] = useState('Employees'),
    [search, filter] = useState(''),
    [state, select] = useState('Active');
  const [selected, pick] = useState(''),
    [history, show] = useState<Entry[]>([]);
  const [action, act] = useState(''),
    [target, setTarget] = useState('');
  const person = data?.people.find((p) => p.id === selected);
  const company = (id?: string | null) => data?.companies.find((e) => e.id === id)?.name || 'Unconfirmed';
  function reset() {
    act('');
    setTarget('');
    setError('');
    tell('');
  }
  async function load() {
    reset();
    setBusy(true);
    pick('');
    setData(undefined);
    try {
      setData(await registryRequest('read'));
    } catch {
      setError('Registry unavailable. Check your global HR or board access and try again.');
    } finally {
      setBusy(false);
    }
  }
  React.useEffect(() => {
    void load();
  }, []);
  async function detail(id: string) {
    reset();
    setBusy(true);
    show([]);
    pick('');
    try {
      show(await registryRequest('history', { person: id }));
      pick(id);
    } catch {
      setError('Could not open history. Refresh and try again.');
    } finally {
      setBusy(false);
    }
  }
  function start(name: string, id = '') {
    reset();
    act(name);
    setTarget(id);
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !action) return;
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const args = {
      ...form,
      person: person?.id,
      rev: person?.rev,
      entity: form.entity || person?.mapped,
      target: form.site === 'clear' ? null : form.site || target || null,
    };
    const subject =
      person?.name ||
      data?.units.find((u) => u.id === target)?.name ||
      data?.authorities.find((a) => a.id === target)?.name ||
      form.name;
    if (!window.confirm(labels[action] + ' — ' + subject + '? This creates a permanent registry entry.'))
      return;
    setError('');
    setBusy(true);
    try {
      setData(await registryRequest(action, args));
      pick('');
      reset();
      tell('Registry entry recorded. Employment and payroll records are unchanged.');
    } catch {
      setError(
        'Could not verify the save. Refresh and check the history, permissions and document details before retrying.',
      );
    } finally {
      setBusy(false);
    }
  }
  const active = data?.people.filter((p) => p.status === 'Active') || [];
  const people =
    data?.people.filter(
      (p) =>
        (state === 'History' || (p.status === 'Active' && (state === 'Active' || p.state === state))) &&
        [p.name, p.number, p.unit, p.department, p.branch, p.location, company(p.employer), company(p.mapped)]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    ) || [];
  const control = (name: string, id = '') => (
    <button key={name} type="button" className={button} onClick={() => start(name, id)}>
      {labels[name]}
    </button>
  );
  return (
    <fieldset disabled={busy} className="min-w-0 mt-3 space-y-3 text-sm break-words">
      <div className="flex gap-2 flex-wrap">
        {['Employees', 'Units & sites', 'Signing authority'].map((t) => (
          <button
            key={t}
            type="button"
            className={button + (t === tab ? ' bg-indigo-100 dark:bg-indigo-950' : '')}
            aria-pressed={tab === t}
            onClick={() => {
              choose(t);
              pick('');
              reset();
            }}
          >
            {t}
          </button>
        ))}
        <button type="button" className="underline px-2" onClick={load}>
          Refresh
        </button>
      </div>
      {busy && <p role="status">Checking registry…</p>}
      {message && <p role="status">{message}</p>}
      {data && (
        <>
          {tab === 'Employees' && !person && (
            <>
              <p>
                Compare the legal employer with the operational assignment. Payroll matches still need document
                verification.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  aria-label="Find employee"
                  className={field + ' flex-1 basis-52'}
                  placeholder="Search employee, unit or company"
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                />
                <select
                  className={field + ' sm:max-w-60'}
                  aria-label="Review status"
                  value={state}
                  onChange={(e) => select(e.target.value)}
                >
                  {[
                    'Active',
                    'Conflict',
                    'Flagged',
                    'Unmapped',
                    'Review',
                    'Payroll match',
                    'Confirmed',
                    'History',
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s === 'History'
                        ? 'Include former staff with history'
                        : s +
                          ' (' +
                          (s === 'Active' ? active.length : active.filter((p) => p.state === s).length) +
                          ')'}
                    </option>
                  ))}
                </select>
              </div>
              <div className="max-h-96 overflow-auto divide-y">
                {!people.length && <p>No matching employees.</p>}
                {people.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => detail(p.id)}
                    className="w-full text-left py-3 flex justify-between items-center gap-3 hover:bg-indigo-500/10"
                  >
                    <span>
                      <strong>
                        {p.name} · {p.number}
                      </strong>
                      <br />
                      {p.unit || 'No unit'} · {p.department || 'No department'}
                      <br />
                      Legal employer · {company(p.employer)}
                    </span>
                    <span
                      className={
                        ['Flagged', 'Conflict', 'Unmapped'].includes(p.state)
                          ? 'text-amber-800 dark:text-amber-300 font-bold'
                          : ''
                      }
                    >
                      {p.status === 'Active' ? p.state : p.status}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
          {person && (
            <>
              <button
                type="button"
                className="underline"
                onClick={() => {
                  pick('');
                  reset();
                }}
              >
                ← Employees
              </button>
              <h3 className="text-lg font-semibold">
                {person.name} · {person.state}
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Object.entries({
                  'Legal employer': company(person.employer),
                  'Operational unit': person.unit,
                  Department: person.department,
                  'Profile location': person.branch,
                  'Reviewed work site': person.location,
                  'Initial unit mapping': company(person.baseline),
                  'Current unit mapping': company(person.mapped),
                  'Approved payroll mapping': company(person.payroll),
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt className="opacity-75">{k}</dt>
                    <dd className="font-medium">{v || 'Unrecorded'}</dd>
                  </div>
                ))}
              </dl>
              {person.state === 'Conflict' && (
                <p>
                  Check the unit, department, site and payroll records. Refer any employer change for separate
                  review.
                </p>
              )}
              {person.id !== data.viewer && person.status === 'Active' && !action && (
                <div className="flex flex-wrap gap-2">
                  {['Payroll match', 'Review'].includes(person.state) && !person.employer && control('confirm')}
                  {person.state !== 'Flagged' ? control('flag') : data.board && control('resolve')}
                  {control('location')}
                  {data.board && control('authorize')}
                </div>
              )}
            </>
          )}
          {tab === 'Units & sites' && !action && (
            <>
              <p>Unit mappings guide review. A location alone does not determine employment.</p>
              {data.board && control('company')}
              {data.units.map((u) => (
                <div key={u.id} className="border-t pt-2">
                  <strong>{u.name}</strong> · {company(u.entity)}
                  <p>
                    Sites ·{' '}
                    {data.sites
                      .filter((s) => s.unit === u.id)
                      .map((s) => s.name)
                      .join(', ') || 'None recorded'}
                  </p>
                  {u.evidence && <p>{u.evidence}</p>}
                  {!u.entity && data.board && control('map', u.id)}
                </div>
              ))}
            </>
          )}
          {tab === 'Signing authority' && !action && (
            <>
              <p>
                Board members can record a documented mandate from the employee’s record. This register does not
                grant system permissions or sign a contract.
              </p>
              {data.companies.map((c) => (
                <div key={c.id} className="border-t pt-2">
                  <strong>{c.name}</strong>
                  {!data.authorities.some((a) => a.entity === c.id && a.state === 'Active') && (
                    <p>No active authority recorded</p>
                  )}
                  {data.authorities
                    .filter((a) => a.entity === c.id)
                    .map((a) => (
                      <div key={a.id} className="py-2">
                        {a.name} · {a.state} · {a.mandate}
                        <br />
                        {a.starts} – {a.ends} · {a.evidence}
                        {a.revocation && <p>Revocation · {a.revocation}</p>}
                        {data.board && !a.revocation && control('revoke', a.id)}
                      </div>
                    ))}
                </div>
              ))}
            </>
          )}
          {action && (
            <form className="rounded-xl border p-3 space-y-3" onSubmit={save} key={action}>
              <strong>
                {labels[action]} {data.units.find((u) => u.id === target)?.name}
              </strong>
              {action === 'confirm' && (
                <p>
                  Confirm {company(person?.mapped)} only after matching the signed employment record and
                  checking for conflicting evidence. This cannot be replaced through a PAN or profile edit.
                </p>
              )}
              {action === 'flag' && (
                <p>This will block new employer-specific HR notices for this employee pending review.</p>
              )}
              {action === 'resolve' && (
                <p>
                  Clear the flag only after investigating the discrepancy. The existing employer remains
                  unchanged.
                </p>
              )}
              {action === 'company' && (
                <label>
                  Registered legal name
                  <input name="name" className={field} required minLength={2} maxLength={180} />
                </label>
              )}
              {['map', 'authorize'].includes(action) && (
                <label>
                  Corporation
                  <select name="entity" className={field} required defaultValue="">
                    <option value="">Choose corporation</option>
                    {data.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {action === 'location' && (
                <label>
                  Work site
                  <select className={field} name="site" required defaultValue="">
                    <option value="">Choose site</option>
                    {data.sites
                      .filter((s) => s.unit === person?.unit_id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    <option value="clear">Clear recorded site</option>
                  </select>
                </label>
              )}
              {action === 'authorize' && (
                <>
                  <label>
                    Documents and limits covered
                    <input className={field} name="mandate" required minLength={4} maxLength={160} />
                  </label>
                  <label>
                    Valid from today or later
                    <input className={field} name="starts" type="date" required />
                  </label>
                  <label>
                    Valid through
                    <input className={field} name="ends" type="date" required />
                  </label>
                </>
              )}
              {action === 'revoke' &&
                data.authorities
                  .filter((a) => a.id === target)
                  .map((a) => (
                    <p key={a.id}>
                      {a.name} · {company(a.entity)} · {a.mandate}
                    </p>
                  ))}
              <label className="block">
                Document or review reference
                <input
                  name="evidence"
                  className={field}
                  required
                  minLength={6}
                  maxLength={240}
                  placeholder="Reference and date only. Omit sensitive details."
                />
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" required />I checked the source record and confirm this entry.
              </label>
              <div className="flex gap-2">
                <button className={button} type="submit">
                  Save entry
                </button>
                <button type="button" onClick={reset}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {person && !action && (
            <details>
              <summary className="cursor-pointer font-medium">History ({history.length})</summary>
              {history.map((h, i) => (
                <p key={i} className="py-2 border-b">
                  {new Date(h.recorded).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} PHT · {h.event} ·{' '}
                  {h.actor || 'System'}
                  <br />
                  {[h.company, h.unit, h.department, h.site, h.evidence].filter(Boolean).join(' · ')}
                </p>
              ))}
            </details>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </fieldset>
  );
}
