import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { phTime, workflowRpc } from '../../modules/nte/workflow';
import ServiceReceiptForm from '../../modules/nte/ServiceReceiptForm';
import { retryTransientSupabaseRead, supabase } from '../../services/supabaseClient';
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
const title = 'NTEs to Serve in Person';
const explanation = 'These employees haven’t acknowledged their notices in HRIS, so HR needs to serve them in person.';
type UnitGroup = { id: string; name: string; pending: string[]; longest: number | null; unassigned: number; owners: Map<string,number> };

function groupByUnit(cases: ServiceCase[]) {
  const groups = new Map<string, UnitGroup>();
  for (const c of cases) {
    const id = c.unitId ?? 'unknown';
    const group: UnitGroup = groups.get(id) ?? { id, name: c.unit, pending: [], longest: null, unassigned: 0, owners: new Map() };
    if (!c.receivedAt) {
      group.pending.push(c.id);
      if (!c.assignee) group.unassigned++;
      const name=c.owner || 'Unassigned';group.owners.set(name,(group.owners.get(name)||0)+1);
      if (c.days != null) group.longest = Math.max(group.longest ?? c.days, c.days);
    }
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => b.pending.length - a.pending.length || a.name.localeCompare(b.name));
}

function serviceMode(user: User | null | undefined): Worklist['mode'] {
  const roles = [user?.role, ...(user?.roles || [])];
  if (roles.includes(Role.BOD)) return 'monitor';
  if (roles.includes(Role.HRManager)) return 'manager';
  if (roles.includes(Role.HRStaff)) return 'staff';
  if (roles.includes(Role.Admin)) return 'monitor';
  return 'none';
}

function ServiceList({ data, refresh, assigned }: { key?: React.Key; data: Worklist; refresh: () => void; assigned:(ids:string[],person:string)=>void }) {
  const [unit, setUnit] = useState<string | null>(null);
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [assignee, setAssignee] = useState('');
  const [telegram, setTelegram] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const unitButtons = useRef(new Map<string, HTMLButtonElement>());
  const pending = useRef<{ key: string; id: string } | null>(null);
  const lock = useRef(false);
  const manager = data.mode === 'manager', monitor = data.mode === 'monitor';
  const groups = groupByUnit(data.cases);
  const activeGroup = groups.find(g => g.id === unit);
  const inUnit = data.cases.filter(c => (c.unitId ?? 'unknown') === unit);
  const outstanding = inUnit.filter(c => !c.receivedAt);
  const unassigned = outstanding.filter(c => !c.assignee).length;
  const rows = inUnit.filter(c => status === 'received' ? !!c.receivedAt : !c.receivedAt &&
    (status === 'unassigned' ? !c.assignee : status === 'assigned' ? !!c.assignee : true));
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const selection = rows.filter(c => selected.includes(c.id) && !c.receivedAt);
  const selectedAll = rows.length > 0 && selection.length === rows.length;
  const staff = data.staff.filter(person => selection.every(c => person.eligible.includes(c.id)));
  const count = groups.reduce((n, g) => n + g.pending.length, 0);
  const longest = groups.reduce((days, g) => Math.max(days, g.longest ?? -1), -1);
  function resetView() {
    setPage(0); setSelected([]); setAssignee(''); setEditing(null); setSending(null); setError(''); setMessage('');
  }
  function openUnit(group: UnitGroup) {
    resetView();
    setUnit(group.id);
    setStatus(group.pending.length ? 'open' : 'received');

    requestAnimationFrame(() => {
      detailHeading.current?.scrollIntoView({block:'start'});
      detailHeading.current?.focus({preventScroll:true});
    });
  }
  function closeUnit() {
    if (unit) unitButtons.current.get(unit)?.focus();
    setUnit(null);
    resetView();
  }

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
        if(action==='assign') assigned(items.map(c=>c.id),assignee);
        const label = action === 'assign' ? 'assigned to '+(data.staff.find(p=>p.id===assignee)?.name||'the selected staff member') : 'included in the reminder';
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

  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 className="flex flex-wrap items-center gap-2 text-lg font-bold sm:text-xl">{data.mode==='staff'?'My NTEs to Serve':title}
        <span className="rounded-full bg-violet-600 px-2.5 py-0.5 text-base text-white" aria-label={count + ' awaiting service'}>{count}</span>
      </h3>
      {longest >= 0 && <p className="text-sm font-medium">Longest wait {dayLabel(longest)}</p>}
    </div>
    <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{data.mode==='staff'?'Your assigned notices awaiting personal service.':explanation}</p>
    {data.mode==='staff'&&data.cases.some(c=>!c.receivedAt)&&<ul className="mt-3 divide-y">{data.cases.filter(c=>!c.receivedAt).map(c=><li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <div><strong>{c.employee} · {c.number}</strong><p>{c.unit} · {c.days==null?'Awaiting service':dayLabel(c.days)+' waiting'}</p></div>
      <Link className="font-semibold text-violet-700 underline" to={'/feedback/nte/'+c.id+'#nte-receipt'}>Record service</Link>
    </li>)}</ul>}
    <button type="button" disabled={busy} onClick={refresh} className="mt-2 text-sm font-semibold text-violet-700 underline dark:text-violet-300">Refresh assignments</button>
    {message && <p role="status" className="mt-3 text-sm font-medium">{message}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-800 dark:text-red-300">{error}</p>}
    {activeGroup && <section aria-labelledby="nte-service-unit-heading" className="mt-5 space-y-3 border-t border-slate-300 pt-4 dark:border-slate-600">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id="nte-service-unit-heading" tabIndex={-1} ref={detailHeading} className="scroll-mt-24 text-base font-semibold">{manager && outstanding.length?'Assign staff · ':''}{activeGroup.name}</h4>
        <button className="min-h-10 text-sm underline" type="button" disabled={busy} onClick={closeUnit}>Close list</button>
      </div>
      <div className="max-w-md">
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
          Select all {rows.length} in {activeGroup.name}</label>
        {!selection.length && <p className="text-sm">Select individual notices below or use Select all to choose an assignee.</p>}
        {selection.length > 0 && <>
          <label className="block text-sm font-medium">Assign {selection.length} selected to
            <select className={field} value={staff.some(p => p.id === assignee) ? assignee : ''} onChange={e => setAssignee(e.target.value)}>
              <option value="">Choose HR staff</option>{staff.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          {!staff.length && <p className="text-sm">No HR staff member has access to every selected notice. Select fewer notices to assign them separately.</p>}
          {selection.some(c => c.assignee) && <p className="text-sm">Assigning these notices will update the staff member responsible for any already assigned.</p>}
          <label className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" checked={telegram} onChange={e => setTelegram(e.target.checked)}/>Also notify staff on Telegram</label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !staff.some(p => p.id === assignee)} onClick={() => act('assign',selection)}>Assign selected</Button>
            <Button size="sm" variant="secondary" disabled={busy || selection.some(c => !c.assignee)} onClick={() => act('remind',selection)}>Remind assigned staff</Button>
          </div>
        </>}
      </fieldset>}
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
              setEditing(null); setMessage('Service entry saved for ' + (c.employee || c.number) + '. Open the case to review proof or mark it served.'); refresh();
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
    </section>}
    {groups.length ? <div className="mt-4 overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
      <table className="w-full table-fixed text-left text-sm sm:table-auto">
        <caption className="sr-only">Personal service by business unit</caption>
        <thead className="bg-slate-100 dark:bg-slate-700">
          <tr><th scope="col" className="w-2/5 px-2 py-2 sm:w-auto sm:px-4">Business unit</th>
            <th scope="col" className="w-1/4 px-2 py-2 sm:w-auto sm:px-4">Awaiting service</th>
            <th scope="col" className="hidden px-4 py-2 sm:table-cell">Longest wait</th>
            <th scope="col" className="hidden px-4 py-2 sm:table-cell">Assigned staff</th>
            <th scope="col" className="px-2 py-2 sm:px-4">Action</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-300 dark:divide-slate-600">{groups.map(g => {
          const action = !manager || !g.pending.length ? 'View notices' : g.unassigned ? 'Assign staff' : 'Change assignee';
          return <tr key={g.id} className={g.id === unit ? 'bg-violet-50 dark:bg-slate-700/50' : ''}>
            <th scope="row" className="break-words px-2 py-2 font-medium sm:px-4">
              {g.name}
              {g.owners.size>0 && <span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300 sm:hidden">{[...g.owners].map(([name,n])=>name+' · '+n).join(' | ')}</span>}
              {g.longest != null && <span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300 sm:hidden">Longest wait {dayLabel(g.longest)}</span>}
            </th>
            <td className="px-2 py-2 tabular-nums sm:px-4">{g.pending.length}</td>
            <td className="hidden px-4 py-2 sm:table-cell">{g.longest == null ? '—' : dayLabel(g.longest)}</td>
            <td className="hidden px-4 py-2 sm:table-cell">{[...g.owners].map(([name,n])=>name+' · '+n).join(' | ') || '—'}</td>
            <td className="px-2 sm:px-4"><button type="button" disabled={busy}
              ref={button => { if (button) unitButtons.current.set(g.id, button); else unitButtons.current.delete(g.id); }}
              aria-label={action + ' for ' + g.name} aria-expanded={g.id === unit}
              className="min-h-11 text-left font-semibold text-violet-800 hover:underline dark:text-violet-300"
              onClick={() => openUnit(g)}>{action} <span aria-hidden="true">→</span></button></td>
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="mt-4 text-sm">No notices awaiting personal service.</p>}


  </>;
}

export function usePersonalServiceDashboard() {
  const { user } = useAuth();
  const mode = serviceMode(user);
  const owner = user?.id && mode !== 'none' ? user.id + '/' + mode : null;
  const [result, setResult] = useState<{ owner: string; data: Worklist | null; failed: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const sectionRef = useRef<HTMLElement | null>(null);
  const followDashboardLink = useCallback((section: HTMLElement | null) => {
    sectionRef.current = section;
    if (section && window.location.hash === '#' + sectionId) section.scrollIntoView({ block: 'start' });
  }, []);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    let loading = false, lastFinished = 0;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const { data, error } = await retryTransientSupabaseRead(
          () => supabase.rpc('get_nte_service_worklist').abortSignal(controller.signal), controller.signal);
        if (error || !data || !['manager','staff','monitor','none'].includes(data.mode) ||
          !Array.isArray(data.cases) || !Array.isArray(data.staff)) throw Error();
        if (!controller.signal.aborted) setResult({ owner, data, failed: false });
      } catch {
        if (!controller.signal.aborted) setResult(prev => ({ owner, data: prev?.owner === owner ? prev.data : null, failed: true }));
      } finally { loading = false; lastFinished = Date.now(); }
    }
    const onFocus = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFinished >= 1000) void load();
    };
    const timer = window.setInterval(() => {
      const rect = sectionRef.current?.getBoundingClientRect();
      if (rect && rect.bottom > 0 && rect.top < window.innerHeight) onFocus();
    }, 60000);
    void load();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [owner,retry]);
  const current = result?.owner === owner ? result : null;
  const displayMode = current?.data?.mode ?? mode;
  if (!owner || displayMode === 'none') return null;
  const refresh = () => setRetry(n => n+1);
  const assigned=(ids:string[],person:string)=>setResult(prev=>{
    if(prev?.owner!==owner||!prev.data)return prev;
    const name=prev.data.staff.find(s=>s.id===person)?.name;
    if(!name)return prev;
    return {...prev,data:{...prev.data,cases:prev.data.cases.map(c=>ids.includes(c.id)&&c.assignee!==person?{...c,assignee:person,owner:name,revision:c.revision+1}:c)}};
  });
  return <section id={sectionId} aria-label={title} ref={followDashboardLink}
    className="min-w-0 scroll-mt-24 rounded-xl border border-slate-300 bg-white p-3 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 sm:p-5">
    {current?.data ? <ServiceList key={owner} data={current.data} refresh={refresh} assigned={assigned}/> :
      <><h3 className="text-lg font-bold sm:text-xl">{title}</h3><p className="mt-1 text-sm">{explanation}</p></>}
    {!current && <p role="status" className="text-sm">Loading notices…</p>}
    {current?.failed && <p role="alert" className="mt-3 text-sm">
      {current.data ? 'Showing the last loaded notices. The update could not be completed.' : 'The service list could not load.'}{' '}
      <button type="button" className="min-h-10 font-semibold underline" onClick={refresh}>Retry</button>
    </p>}
  </section>;
}
