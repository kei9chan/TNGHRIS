import React, { useEffect, useState } from 'react';
import { fetchTelegramRoster, type TelegramRoster } from '../../services/faqService';

export default function TelegramRosterReply() {
  const [roster, setRoster] = useState<TelegramRoster | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [request, setRequest] = useState(0);
  useEffect(() => {
    let active = true;
    fetchTelegramRoster().then(data => {
      if (active) setRoster(data);
    }).catch(failure => {
      if (active) setError(failure?.code === '42501' ? 'Your account does not have access to the staff list.' : 'The Telegram staff list could not load.');
    });
    return () => { active = false; };
  }, [request]);

  const refresh = () => { setError(''); setRoster(null); setRequest(n => n + 1); };
  const linkStyle = 'font-semibold text-indigo-700 underline dark:text-indigo-300';
  if (error) return <p role="alert">{error} <button type="button" onClick={refresh} className={linkStyle}>Retry</button></p>;
  if (!roster) return <p role="status">Checking Telegram connections…</p>;

  const count = roster.units.reduce((n, group) => n + group.names.length, 0);
  const query = filter.trim().toLocaleLowerCase();
  const visible = roster.units.map(group => ({
    unit: group.unit, names: group.unit.toLocaleLowerCase().includes(query) ? group.names : group.names.filter(name => name.toLocaleLowerCase().includes(query)),
  })).filter(group => group.names.length);
  return <section aria-label="Staff who haven’t connected to Telegram" className="space-y-2 break-words text-sm">
    <p><strong>{count} of {roster.total}</strong> active HRIS accounts in your scope still need to connect to the HRIS Telegram bot.</p>
    {count > 0 && <>
      <label className="block">Find a name or business unit
        <input type="search" value={filter} onChange={e => setFilter(e.target.value)} className="mt-1 w-full rounded border border-slate-400 bg-white p-2 text-slate-900 dark:bg-slate-800 dark:text-white" />
      </label>
      {visible.length === 0 && <p>No names or business units match your search.</p>}
      {visible.map(group => <details key={group.unit + (query ? '-filtered' : '')} open={query ? true : undefined} className="rounded border border-slate-300 px-2 dark:border-slate-500">
        <summary className="cursor-pointer py-2 font-semibold">{group.unit} ({group.names.length})</summary>
        <ul className="space-y-1 pb-2 pl-2">{group.names.map((name, index) => <li key={index}>{name}</li>)}</ul>
      </details>)}
    </>}
    <p className="text-xs">Checked {new Date(roster.checkedAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (Manila)</p>
    <button type="button" onClick={refresh} className={linkStyle}>Refresh list</button>
  </section>;
}
