import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import FloatingHelpLauncher from './FloatingHelpLauncher';
import TelegramRosterReply from './TelegramRosterReply';
import { useAuth } from '../../hooks/useAuth';
import { usePermissionsContext } from '../../context/PermissionsContext';
import { Permission, Role, type Resource } from '../../types';
import { rosterQuestion, searchFaq, telegramIntent } from '../../services/faqService';
import { telegramAccount } from '../../services/telegramConnectionService';

const QuestionMarkCircleIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
const XIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>;
const PaperAirplaneIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>;

type Message = { sender: 'user' | 'bot'; text: React.ReactNode };
type Access = { roster: boolean; articles: boolean; policies: boolean };
const actionStyle = 'font-semibold text-indigo-700 underline dark:text-indigo-300';

function FaqChat({ access }: { access: Access }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (new URLSearchParams(location.search).get('faq') === 'open') setIsOpen(true);
    else if (location.pathname === '/approvals' || location.pathname === '/dashboard') setIsOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const last = log.current?.lastElementChild as HTMLElement | null;
    if (last && log.current) log.current.scrollTop = last.offsetTop - 12;
  }, [messages, isOpen]);

  function close() {
    setIsOpen(false);
    if (params.has('faq')) {
      const next = new URLSearchParams(params);
      next.delete('faq');
      setParams(next, { replace: true });
    }
  }

  async function ask(value: string) {
    const question = value.trim();
    if (!question || pending.current) return;
    pending.current = true;
    setBusy(true);
    setInput('');
    setMessages(previous => [...previous, { sender: 'user', text: question }]);
    let reply: React.ReactNode;
    try {
      const intent = telegramIntent(question);
      if (intent === 'roster') {
        reply = access.roster ? <TelegramRosterReply /> : <p>The staff list is restricted to authorized HR, board and admin accounts. You can check your connection in <Link className={actionStyle} to="/my-profile" onClick={close}>My Profile</Link>.</p>;
      } else if (intent === 'personal') {
        const status = await telegramAccount('status');
        reply = <p>{status.connected ? 'Your HRIS account is connected to Telegram.' : 'You haven’t connected your HRIS account to Telegram yet.'} Open <Link className={actionStyle} to="/my-profile" onClick={close}>My Profile</Link> and find Telegram to manage your connection.</p>;
      } else {
        const { results, unavailable, needsTopic } = await searchFaq(question, access);
        reply = <>
          {needsTopic && <p>What topic would you like to look up?</p>}
          {results.length > 0 && <>
            <p>{results.length === 1 ? '1 matching document' : results.length + ' matching documents'}</p>
            <ul className="mt-2 space-y-2">{results.slice(0, 5).map(r => <li key={r.link}>
              <span className="block text-xs">{r.type}</span>
              <Link to={r.link} className={actionStyle} onClick={() => setIsOpen(false)}>{r.title}</Link>
            </li>)}</ul>
            {results.length > 5 && <p className="mt-2 text-xs">Showing the first 5. Add a keyword to narrow your search.</p>}
          </>}
          {!needsTopic && !results.length && !unavailable.length && <p>I couldn’t find a matching document. Try a keyword such as “attendance”.</p>}
          {!!unavailable.length && <p className="mt-1">Couldn’t search {unavailable.join(', ')}. <button className={actionStyle} onClick={() => void ask(question)}>Try again</button></p>}
        </>;
      }
    } catch {
      reply = <p>This request could not load. <button className={actionStyle} onClick={() => void ask(question)}>Try again</button></p>;
    } finally {
      pending.current = false;
      setBusy(false);
    }
    setMessages(previous => [...previous, { sender: 'bot', text: reply }]);
  }

  return <>
    <FloatingHelpLauncher open={isOpen} onOpen={() => setIsOpen(true)}><QuestionMarkCircleIcon /></FloatingHelpLauncher>
    {isOpen && <div role="dialog" aria-label="FAQ Bot" className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-50 flex h-[70vh] max-h-[min(600px,calc(100dvh-10rem))] w-[calc(100%-2rem)] max-w-sm flex-col rounded-lg bg-white shadow-2xl dark:bg-slate-800 md:right-8 lg:bottom-8">
      <div className="flex items-center justify-between rounded-t-lg bg-indigo-600 px-4 py-2">
        <h3 className="font-semibold text-white">FAQ Bot</h3>
        <button type="button" aria-label="Close FAQ Bot" onClick={close} className="flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-indigo-700"><XIcon /></button>
      </div>
      <div ref={log} role="log" aria-label="FAQ conversation" className="relative min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 text-sm text-gray-800 dark:text-gray-100">
        <div className="rounded-lg bg-gray-100 p-3 dark:bg-slate-700">
          <p>Ask about company policies, memos or procedures.</p>
          {access.roster && <button type="button" className={'mt-2 text-left ' + actionStyle} onClick={() => void ask(rosterQuestion)} disabled={busy}>{rosterQuestion}</button>}
        </div>
        {messages.map((m, i) => <div key={i} className={m.sender === 'user' ? 'flex justify-end' : 'flex justify-start'}>
          <div className={'min-w-0 max-w-full break-words rounded-lg px-3 py-2 ' + (m.sender === 'user' ? 'bg-indigo-600 text-white' : 'bg-gray-100 dark:bg-slate-700')}>{m.text}</div>
        </div>)}
        {busy && <p role="status">Checking HRIS…</p>}
      </div>
      <form className="flex items-center gap-2 border-t border-gray-200 p-3 dark:border-slate-700" onSubmit={e => { e.preventDefault(); void ask(input); }}>
        <input aria-label="Ask a question" placeholder="Ask a question..." value={input} onChange={e => setInput(e.target.value)} className="min-w-0 flex-1 rounded-md border px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-700 dark:text-white" />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Send question" className="rounded-md bg-indigo-600 p-2.5 text-white disabled:opacity-50"><PaperAirplaneIcon /></button>
      </form>
    </div>}
  </>;
}

export default function FaqBot() {
  const { user } = useAuth();
  const { effectiveRbac, authorizationError, loadingPermissions } = usePermissionsContext();
  if (!user) return null;
  const allowed = !!effectiveRbac?.authorized && !authorizationError && !loadingPermissions;
  const mayView = (resource: Resource) => allowed && !!effectiveRbac.features[resource]?.some(p => p === Permission.View || p === Permission.Manage);
  const roster = allowed && [Role.BOD, Role.HRManager, Role.HRStaff, Role.Admin].some(role => effectiveRbac.roles.includes(role))
    && (mayView('Employees') || mayView('EmployeeList' as Resource) || mayView('UserManagement'));
  const access = { roster, articles: mayView('Helpdesk'), policies: mayView('CodeOfDiscipline') };
  return <FaqChat key={JSON.stringify([user.id, user.authUserId, user.businessUnitId, user.departmentId, effectiveRbac?.dataScope, access])} access={access} />;
}
