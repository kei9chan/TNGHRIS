import React, { useEffect, useState } from 'react';
import { supabase } from '../../services/supabaseClient';
import { evidenceArchive, type Report } from './evidenceArchive';

type RecordRow = {
  id: string;
  employer: string;
  name: string;
  title: string;
  number: string;
  status: string;
  reminder?: string;
  signer?: string;
  archived: boolean;
  final_ready: boolean;
  state?: string;
};
const box =
  'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 text-slate-900 min-w-0 break-words';
const btn = 'border border-slate-300 rounded-xl text-sm font-semibold px-4 py-2 disabled:opacity-50';
const primary = 'bg-teal-700 rounded-xl text-white font-semibold px-4 py-3 text-sm disabled:opacity-50';
const field = 'border border-slate-300 bg-white text-slate-900 block rounded-lg p-2 min-w-0 max-w-full';
const muted = 'text-sm text-slate-600';
const dt = (s: string) => new Date(s).toLocaleString('en-PH', { timeZone: 'Asia/Manila' });
async function rpc<T>(action: string, args: object = {}, name = 'document_evidence'): Promise<T> {
  const { data, error } = await supabase.rpc(name, { action, args });
  if (error) throw Error('Access unavailable. Refresh and check your permissions.');
  return data as T;
}

export function PreviewCode() {
  type Sample = {
    id: string;
    email: string;
    issued?: string;
    until: string;
    verified?: string;
    delivery: string;
    remaining: number;
  };
  const [test, set] = useState<Sample | null>(null),
    [code, pin] = useState(''),
    [busy, lock] = useState(false),
    [msg, say] = useState('');
  const read = () => rpc<Sample | null>('read', {}, 'document_sample');
  useEffect(() => {
    let active = true;
    void read()
      .then((x) => {
        if (active) set(x);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!test) return null;
  const sample = test;
  async function submit() {
    if (busy) return;
    lock(true);
    say('');
    try {
      if (!sample.issued) {
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw Error();
        const res = await fetch('/api/cron/approval-reminders', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + data.session.access_token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ kind: 'document-sample', request: sample.id }),
        });
        if (!res.ok) throw Error();
      } else {
        const ok = await rpc<boolean>('verify', { id: sample.id, code }, 'document_sample');
        pin('');
        if (!ok) say('That code did not match. Check your test email.');
      }
    } catch {
      say('Unable to confirm the test. The code may have expired. No automatic resend.');
    } finally {
      try {
        set(await read());
      } catch {
        set(null);
      }
      lock(false);
    }
  }
  return (
    <section className={box}>
      <p className="font-bold text-teal-700 text-xs uppercase">Test only · Email verification</p>
      <h3 className="font-bold text-lg">
        {sample.verified ? 'Code verified' : sample.issued ? 'Check your email' : 'Try a signing code'}
      </h3>
      <p className={muted}>
        Only for {sample.email}. This sample cannot sign a document or acknowledge receipt.
      </p>
      {sample.issued && (
        <p className="font-semibold text-sm">
          {sample.delivery} · {dt(sample.issued)} Manila
        </p>
      )}
      {!sample.verified &&
        (sample.issued ? (
          sample.remaining > 0 && Date.parse(sample.until) > Date.now() ? (
            <div className="flex items-end flex-wrap gap-3">
              <label className="text-sm">
                Six-digit test code · expires {dt(sample.until)} Manila
                <input
                  className={field + ' mt-2 tracking-widest'}
                  value={code}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(e) => pin(e.target.value)}
                />
              </label>
              <button className={primary} disabled={busy || !/^\d{6}$/.test(code)} onClick={submit}>
                Verify test code
              </button>
            </div>
          ) : (
            <p>Code no longer available.</p>
          )
        ) : (
          <button disabled={busy} className={primary} onClick={submit}>
            {busy ? 'Requesting code…' : 'Email one test code to me'}
          </button>
        ))}
      {msg && <p role="alert">{msg}</p>}
    </section>
  );
}

function History({ item, back }: { item: RecordRow; back: () => void }) {
  const [history, set] = useState<Report>(),
    [busy, lock] = useState(false),
    [error, say] = useState('');
  const copy = item.id;
  useEffect(() => {
    let active = true;
    void rpc<Report>('history', { copy })
      .then((v) => {
        if (active) set(v);
      })
      .catch((e) => {
        if (active) say(e.message);
      });
    return () => {
      active = false;
    };
  }, [copy]);
  async function download() {
    if (
      !history?.valid ||
      busy ||
      !window.confirm(
        'Download this confidential HR file? It may include internal scans, witnesses and HR notes.',
      )
    )
      return;
    lock(true);
    say('');
    try {
      const record = await rpc<Report>('export', { copy });
      set(record);
      const zip = await evidenceArchive(copy, record, (p) => rpc<string>('part', p));
      const url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'HR-evidence-' + copy + '.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      say('Export stopped. Reload and verify the record. No partial archive was downloaded.');
    } finally {
      lock(false);
    }
  }
  return (
    <div className={box}>
      <button className="underline text-sm" disabled={busy} onClick={back}>
        Back to records
      </button>
      <h3 className="font-bold text-xl">{item.title}</h3>
      <p>
        {item.name} · {item.number} · {item.employer}
      </p>
      {error && <p role="alert">{error}</p>}
      {history ? (
        <>
          <div
            className={
              history.valid
                ? 'rounded-lg p-3 bg-teal-50 text-teal-900'
                : 'rounded-lg p-3 bg-red-50 text-red-900'
            }
          >
            <b>{history.valid ? 'History and files verified' : 'Verification failed · Export blocked'}</b>
            <p className="text-xs font-mono break-all mt-2">SHA-256 · {history.events.at(-1)?.digest}</p>
          </div>
          <p className={muted}>
            Offboarding permission · {history.exitAccess ? 'On file, subject to portal checks' : 'None'}
          </p>
          {item.state === 'Complete' && !item.final_ready && (
            <p>Signed PDF pending. Open the completed signing request to generate it before exporting.</p>
          )}
          <button
            className={primary}
            disabled={busy || !history.valid || (item.state === 'Complete' && !item.final_ready)}
            onClick={download}
          >
            {busy ? 'Verifying files…' : 'Export private evidence ZIP'}
          </button>
          <p className={muted}>
            Includes the original, available scans, signature record, HR notes, timeline and file checksums.
            Keep the archive private.
          </p>
          <h4 className="font-bold">History · Manila time</h4>
          {[...history.events].reverse().map((e) => {
            const v = JSON.parse(e.payload);
            return (
              <div key={v.seq} className="border-l-2 border-teal-600 pl-3">
                <p className="font-semibold">
                  {v.seq}. {v.event} {v.detail?.outcome}
                </p>
                <p className={muted}>
                  {dt(v.at)} · {e.actor || v.actor || 'System'}
                </p>
                <details>
                  <summary className="text-xs underline cursor-pointer">Event digest</summary>
                  <p className="font-mono text-xs break-all">{e.digest}</p>
                </details>
              </div>
            );
          })}
        </>
      ) : (
        !error && <p>Checking history…</p>
      )}
    </div>
  );
}

function Message({ label, employer }: { label: string; employer: string }) {
  return (
    <div className="rounded-xl bg-teal-50 px-4 py-3 text-slate-900 space-y-2 text-sm">
      <b>{employer}</b>
      <p>
        {label === 'Receipt requested'
          ? 'Please open My Documents and confirm receipt of your private document.'
          : 'Please open My Documents to review a private document awaiting your signature.'}{' '}
        Contact HR if you have questions.
      </p>
      <span className="text-teal-800 font-semibold block">Open My Documents</span>
    </div>
  );
}

export default function Evidence({ person, reminders = false }: { person?: string; reminders?: boolean }) {
  const [items, set] = useState<RecordRow[]>(),
    [chosen, select] = useState<RecordRow>(),
    [search, filter] = useState(''),
    [error, say] = useState('');
  useEffect(() => {
    let active = true;
    void rpc<RecordRow[]>(person ? 'file' : 'index', { person })
      .then((x) => {
        if (active) set(x);
      })
      .catch((e) => {
        if (active) say(e.message);
      });
    return () => {
      active = false;
    };
  }, [person]);
  if (chosen) return <History key={chosen.id} item={chosen} back={() => select(undefined)} />;
  const pool = items?.filter((i) => !reminders || i.reminder) || [];
  const shown = pool.filter((i) =>
    [i.employer, i.title, i.number, i.name, i.signer, i.status]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <section className={box} style={{ colorScheme: 'light' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-lg">
          {person
            ? '201 file · Private correspondence'
            : reminders
              ? 'Reminder previews'
              : 'Evidence register'}
        </h3>
        <span className="rounded-lg bg-slate-100 px-3 py-1 text-sm">
          {items ? pool.length + ' ' + (reminders ? 'pending' : 'records') : 'Checking access…'}
        </span>
      </div>
      {reminders ? (
        <div className="rounded-lg bg-amber-50 text-amber-950 p-3 text-sm">
          <b>Preview only.</b> No messages are sent or scheduled. Questions pause reminders. Signed paper
          receipts, declines and completed requests are excluded.
        </div>
      ) : (
        <p className={muted}>
          {person
            ? 'Service and completed or declined signing records you are authorized to review. Physical file checks stay separate.'
            : 'Check a copy’s history, verify file integrity and download its evidence. Only batches you prepare or review appear here.'}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {pool.length > 0 && (
        <input
          aria-label="Filter correspondence"
          placeholder="Search name, employer, title or status"
          className={field + ' w-full'}
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
      )}
      {items && !shown.length && (
        <p>
          {search
            ? 'No matching records.'
            : reminders
              ? 'No pending reminders.'
              : 'No private correspondence to display.'}
        </p>
      )}
      {reminders && items && !pool.length && (
        <>
          <p className={muted}>Sample only · No recipient</p>
          <Message label="Signature requested" employer="Example employer" />
        </>
      )}
      {shown.map((i) => (
        <div className="space-y-3 border-t pt-4" key={i.id}>
          <div className="flex justify-between items-center flex-wrap gap-3">
            <div>
              <b>{reminders ? i.signer || i.name : i.name}</b>
              <p>{reminders ? i.reminder : i.title}</p>
              <p className={muted}>
                {i.employer} · {i.status}
                {i.archived ? ' · Archived' : ''}
              </p>
            </div>
            {!reminders && (
              <button className={btn} onClick={() => select(i)}>
                Verify history
              </button>
            )}
          </div>
          {reminders && <Message label={i.reminder!} employer={i.employer} />}
        </div>
      ))}
    </section>
  );
}
