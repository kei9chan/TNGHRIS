import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { phTime, workflowRpc } from '../../modules/nte/workflow';
import ServiceReceiptForm from '../../modules/nte/ServiceReceiptForm';
import { Role, type User } from '../../types';
import Button from '../ui/Button';

type ServiceCase = {
  id: string; version: number; revision: number; number: string; employee: string; days: number | null;
  unitId: string | null; unit: string; assignee: string | null; owner: string | null;
  remindedAt: string | null; receivedAt: string | null; recordedBy: string | null; method: string | null;
  employeeTelegram: string | null; canRecord: boolean;
};
type Worklist = {
  mode: 'manager' | 'staff' | 'monitor' | 'none';
  cases: ServiceCase[];
  staff: { id: string; name: string; eligible: string[] }[];
};
type Action = 'assign' | 'remind' | 'employee_link';
type Result = { affected: number; notified: number; telegramQueued: number };
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const dayLabel = (days: number) => days === 1 ? '1 day' : days + ' days';
const pageSize = 10;
const sectionId = 'nte-personal-service';
const titles = {
  manager: 'NTEs awaiting personal service',
  staff: 'My personal service assignments',
  monitor: 'NTE personal service monitoring',
};

function serviceMode(user: User | null | undefined): Worklist['mode'] {
  const roles = [user?.role, ...(user?.roles || [])];
  if (roles.includes(Role.BOD)) return 'monitor';
  if (roles.includes(Role.HRManager)) return 'manager';
  if (roles.includes(Role.HRStaff)) return 'staff';
  if (roles.includes(Role.Admin)) return 'monitor';
  return 'none';
}

function ServiceList({ data, title, refresh }: { key?: React.Key; data: Worklist; title: string; refresh: () => void }) {
  const [unit, setUnit] = useState('all');
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [assignee, setAssignee] = useState('');
  const [telegram, setTelegram] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [open, setOpen] = useState(() => window.location.hash === '#' + sectionId);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const lock = useRef(false);
  const manager = data.mode === 'manager', monitor = data.mode === 'monitor';
  const units = new Map(data.cases.map(c => [c.unitId || 'unknown', c.unit]));
  const inUnit = data.cases.filter(c => unit === 'all' || (c.unitId || 'unknown') === unit);
  const outstanding = inUnit.filter(c => !c.receivedAt);
  const unassigned = outstanding.filter(c => !c.assignee).length;
  const rows = inUnit.filter(c => status === 'received' ? !!c.receivedAt : !c.receivedAt &&
    (status === 'unassigned' ? !c.assignee : status === 'assigned' ? !!c.assignee : true));
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const selection = rows.filter(c => selected.includes(c.id) && !c.receivedAt);
  const selectedAll = rows.length > 0 && selection.length === rows.length;
  const staff = data.staff.filter(person => selection.every(c => person.eligible.includes(c.id)));
  const count = data.cases.filter(c => !c.receivedAt).length;
  const longest = data.cases.find(c => !c.receivedAt && c.days != null)?.days;
  function resetView() {
    setPage(0); setSelected([]); setAssignee(''); setEditing(null); setSending(null); setError('');
  }
  useEffect(() => {
    function followLink() {
      if (window.location.hash === '#' + sectionId) {
        setOpen(true);
        document.getElementById(sectionId)?.scrollIntoView({ block: 'start' });
      }
    }
    followLink(); window.addEventListener('hashchange', followLink);
    return () => window.removeEventListener('hashchange', followLink);
  }, []);

  async function act(action: Action, items: ServiceCase[]) {
    if (lock.current || !items.length) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    const args = { p_action: action, p_cases: items.map(({ id, version, revision }) => ({ id, version, revision })),
      p_assignee: action === 'assign' ? assignee : null, p_telegram: action === 'employee_link' || telegram };
    const key = JSON.stringify(args);
    try {
      if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
      const result = await workflowRpc<Result>('manage_nte_service', { p_command: pending.current.id, ...args });
      if (action === 'employee_link') {
        setMessage('Employee notice queued for private Telegram delivery.'); setSending(null);
      } else {
        const label = action === 'assign' ? 'assigned' : 'included in the reminder';
        const alerts = result.notified + ' HRIS notification' + (result.notified === 1 ? '' : 's');
        const unavailable = result.notified - result.telegramQueued;
        const bot = telegram ? ' · ' + result.telegramQueued + ' queued for Telegram' +
          (unavailable ? ' · ' + unavailable + ' HRIS only (Telegram unlinked or limited to approvals)' : '') : '';
        setMessage(result.affected ? result.affected + (result.affected === 1 ? ' notice ' : ' notices ') + label + '. ' + alerts + bot + '.' : 'The selected notices already have this assignee.');
        setSelected([]); setAssignee('');
      }
      pending.current = null; refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save. Retry the action.'); refresh();
    } finally { lock.current = false; setBusy(false); }
  }

  return <details open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">
      {title} ({count})
      <span className="mt-1 block text-sm font-normal">
        {longest != null && <>Longest wait {dayLabel(longest)} · </>}
        <span className="font-medium underline">{open ? 'Hide list' : monitor ? 'View progress by business unit' : manager ? 'Open assignment list' : 'View my assignments'}</span>
      </span>
    </summary>
    <div className="mt-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Business unit
          <select className={field} value={unit} disabled={busy} onChange={e => { setUnit(e.target.value); resetView(); }}>
            <option value="all">All business units</option>
            {[...units].sort((a,b) => a[1].localeCompare(b[1])).map(([id,label]) =>
              <option key={id} value={id}>{label} ({data.cases.filter(c => !c.receivedAt && (c.unitId || 'unknown') === id).length} awaiting)</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">Show
          <select className={field} value={status} disabled={busy} onChange={e => { setStatus(e.target.value); resetView(); }}>
            <option value="open">Awaiting service ({outstanding.length})</option>
            {data.mode !== 'staff' && <><option value="unassigned">Unassigned ({unassigned})</option>
              <option value="assigned">Assigned ({outstanding.length - unassigned})</option></>}
            <option value="received">Received in the last 30 days ({inUnit.length - outstanding.length})</option>
          </select>
        </label>
      </div>
      {manager && status !== 'received' && rows.length > 0 && <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-lg border border-slate-300 p-3 dark:border-slate-600">
        <label className="flex min-h-10 items-center gap-2 font-medium"><input type="checkbox" checked={selectedAll}
          ref={node => { if (node) node.indeterminate = !!selection.length && !selectedAll; }}
          onChange={() => setSelected(selectedAll ? [] : rows.map(c => c.id))}/>
          Select all {rows.length} in {unit === 'all' ? 'this view' : units.get(unit)}</label>
        {selection.length > 0 && <>
          <label className="block text-sm font-medium">Assign {selection.length} selected to
            <select className={field} value={staff.some(p => p.id === assignee) ? assignee : ''} onChange={e => setAssignee(e.target.value)}>
              <option value="">Choose HR staff</option>{staff.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" checked={telegram} onChange={e => setTelegram(e.target.checked)}/>Also notify staff on Telegram</label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !staff.some(p => p.id === assignee)} onClick={() => act('assign',selection)}>Assign selected</Button>
            <Button size="sm" variant="secondary" disabled={busy || selection.some(c => !c.assignee)} onClick={() => act('remind',selection)}>Remind assigned staff</Button>
          </div>
        </>}
      </fieldset>}
      {message && <p role="status" className="text-sm font-medium">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-300">{error}</p>}
      {!rows.length && <p className="text-sm">No notices in this view.</p>}
      <ul className="divide-y divide-slate-300 dark:divide-slate-700">{rows.slice(current*pageSize,(current+1)*pageSize).map(c =>
        <li className="space-y-2 py-3" key={c.id}>
          <div className="flex items-start gap-2">
            {manager && !c.receivedAt && <input type="checkbox" className="mt-1.5" aria-label={'Select ' + c.number} checked={selected.includes(c.id)} disabled={busy}
              onChange={e => setSelected(ids => e.target.checked ? [...ids,c.id] : ids.filter(id => id !== c.id))}/>}
            <div className="min-w-0 flex-1">
              <Link className="break-words font-semibold text-violet-800 underline dark:text-violet-300" to={'/feedback/nte/'+c.id+'#nte-receipt'}>{c.employee || 'Employee'} · {c.number || 'View NTE'}</Link>
              <p className="break-words text-sm">{c.unit} · {c.owner || 'Unassigned'}{!c.receivedAt && c.days != null && ' · ' + dayLabel(c.days) + ' waiting'}</p>
              {c.remindedAt && <p className="text-sm">Last reminder {phTime(c.remindedAt)}</p>}
              {c.receivedAt && <p className="text-sm">{c.method} · {phTime(c.receivedAt)}{c.recordedBy && ' · ' + c.recordedBy}</p>}
              {c.employeeTelegram && <p className="text-sm">Employee Telegram notice · {c.employeeTelegram}</p>}
            </div>
          </div>
          {c.canRecord && !monitor && !c.receivedAt && (editing === c.id ?
            <ServiceReceiptForm nteId={c.id} method="personal" onCancel={() => setEditing(null)} onRecorded={() => {
              setEditing(null); setMessage('Receipt recorded for ' + (c.employee || c.number) + '.'); refresh();
            }}/> : <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy} onClick={() => { setEditing(c.id); setSending(null); }}>Record personal service</Button>
              {sending !== c.id && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setSending(c.id)}>Send notice via Telegram</Button>}
            </div>)}
          {sending === c.id && c.canRecord && !monitor && !c.receivedAt && <div className="space-y-2 text-sm">
            <p>The employee will get a private link to the issued NTE. Personal service stays open until receipt is documented.</p>
            <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => act('employee_link',[c])}>Send employee link</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setSending(null)}>Cancel</Button></div>
          </div>}
        </li>)}</ul>
      {rows.length > pageSize && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button className="min-h-11 underline disabled:opacity-40" disabled={busy || current===0} onClick={() => setPage(current-1)}>Previous</button>
        <span>{current*pageSize+1}–{Math.min((current+1)*pageSize,rows.length)} of {rows.length}</span>
        <button className="min-h-11 underline disabled:opacity-40" disabled={busy || (current+1)*pageSize>=rows.length} onClick={() => setPage(current+1)}>Next</button>
      </div>}
    </div>
  </details>;
}

export function usePersonalServiceDashboard() {
  const { user } = useAuth();
  const mode = serviceMode(user);
  const owner = user?.id && mode !== 'none' ? user.id + '/' + mode : null;
  const [result, setResult] = useState<{ owner: string; data: Worklist | null; failed: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!owner) return;
    let active = true, loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const data = await workflowRpc<Worklist>('get_nte_service_worklist');
        if (!data || !(data.mode === 'none' || Object.hasOwn(titles, data.mode)) ||
          !Array.isArray(data.cases) || !Array.isArray(data.staff)) throw Error();
        if (active) setResult({ owner, data, failed: false });
      } catch {
        if (active) setResult(prev => ({ owner, data: prev?.owner === owner ? prev.data : null, failed: true }));
      } finally { loading = false; }
    }
    void load(); window.addEventListener('focus', load);
    return () => { active = false; window.removeEventListener('focus', load); };
  }, [owner,retry]);
  const current = result?.owner === owner ? result : null;
  const displayMode = current?.data?.mode ?? mode;
  if (!owner || displayMode === 'none') return { panel: null, actionLink: null };
  const title = titles[displayMode];
  const refresh = () => setRetry(n => n+1);
  const panel = <section id={sectionId} aria-label={title}
    className="mb-4 scroll-mt-24 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100">
    {current?.data ? <ServiceList key={owner} data={current.data} title={title} refresh={refresh}/> :
      <h2 className="font-semibold">{title}</h2>}
    {!current && <p role="status" className="text-sm">Loading notices…</p>}
    {current?.failed && <p role="alert" className="text-sm">Could not refresh personal service. <button type="button" className="underline" onClick={refresh}>Retry</button></p>}
  </section>;
  const actionLink = displayMode !== 'monitor' && current?.data?.cases.some(c => !c.receivedAt) ?
    <a href={'#' + sectionId} className="block font-semibold text-violet-800 underline dark:text-violet-300"
      onClick={() => {
        const list = document.getElementById(sectionId)?.querySelector('details');
        if (list) list.open = true;
      }}>{title} →</a> : null;
  return { panel, actionLink };
}
