import React, { useEffect, useState, useRef } from 'react';
import { supabase } from '../../services/supabaseClient';
import { requirement, type Batch, type Verification, verifyPdf, type Label, type Copy } from './service';

export type Summary = Verification & {
  id: string;
  copy: string;
  state: string;

  title: string;
  employer: string;
  signed?: string;
};
export const requestStatus = (d: Summary) =>
  d.state === 'Signing' && !d.otp_required
    ? 'Awaiting receipt'
    : d.state === 'Complete' && !d.otp_required
      ? 'Receipt confirmed'
      : d.state;
type Request = Summary & {
  category: string;
  signedByMe: boolean;
  canAnswer: boolean;
  owner: boolean;
  reviewer: boolean;
  canAct: boolean;
  valid: boolean;
  allowed: boolean;
  signer: string;
  person: string;
  statement: string;
  fingerprint: string;
  body?: string;
  pdf?: string;
  steps: { name: string; position: number; statement: string; signed?: string; acknowledged?: string }[];
  notes: { kind: string; message: string; at: string }[];
};
export async function signing<T>(action: string, args: object = {}): Promise<T> {
  const { data, error } = await supabase.rpc('doc_signing', { action, args });
  if (error)
    throw Error(
      error.code === 'P0001' ? error.message : 'Unable to verify this request. Reopen it or contact HR.',
    );
  return data as T;
}
async function server(kind: string, request: string) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw Error('Please sign in again.');
  const response = await fetch('/api/cron/approval-reminders', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, request }),
  });
  if (!response.ok)
    throw Error(
      response.status === 429
        ? 'Please wait at least 90 seconds between codes. Limit of five per hour.'
        : kind === 'document-code'
          ? 'Code unavailable. Check your verified email with HR.'
          : 'Your response was recorded. Please retry the PDF download.',
    );
}
const primary = 'bg-teal-700 text-white font-semibold rounded-xl px-4 py-3 disabled:opacity-50';
const btn = 'rounded-xl border bg-white text-slate-800 px-4 py-2 font-semibold disabled:opacity-50';
const field = 'block w-full min-w-0 rounded-lg border bg-white text-slate-900 px-3 py-2 mt-1';
const box = 'rounded-2xl border bg-white p-4 sm:p-6 space-y-4 text-slate-900 min-w-0 break-words';
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const asUrl = (b: Uint8Array<ArrayBuffer>) => URL.createObjectURL(new Blob([b], { type: 'application/pdf' }));
const date = (s: string) => new Date(s).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) + ' Manila';

type Choice = Label & { preferred: boolean; eligible: boolean };

export function PrepareSignature({
  protectedContract = false,
  copy,
  batch,
  people,
  exit,
  done,
}: {
  protectedContract?: boolean;
  copy: Copy;
  batch: Batch;
  people: Label[];
  exit: () => void;
  done: (id: string) => void;
}) {
  const { mode } = batch,
    [first, setFirst] = useState(''),
    [second, setSecond] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<Choice[]>();
  useEffect(() => {
    if (!protectedContract) return;
    let active = true;
    setFirst('');
    setSecond('');
    setChoices(undefined);
    setError('');
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('contract_choices', { p_copy: copy.id });
        if (error || !Array.isArray(data)) throw Error();
        if (!active) return;
        const options = data as Choice[];
        setChoices(options);
        setFirst(options.find(p => p.preferred)?.id || '');
      } catch {
        if (active) setError('Unable to verify signing authority. Reopen this request.');
      }
    })();
    return () => { active = false; };
  }, [protectedContract, copy.id]);
  const available = protectedContract ? (choices || []).filter(p => p.eligible) : people;
  const held = protectedContract && !available.some(p => p.id === first);
  return (
    <div className={box}>
      <button className="underline" onClick={exit}>
        Back to batch
      </button>
      <h2 className="font-bold text-xl">Prepare request</h2>
      <p>
        {copy.name} · {copy.employer}
      </p>
      <fieldset disabled={busy} className="space-y-4 min-w-0">
        <div className="rounded-xl bg-teal-50 border border-teal-200 p-4 text-teal-900">
          <b>{batch.category}</b>
          <p>{requirement(batch)}</p>
        </div>
        {mode === 'agreement' && (
          <>
            <p className="text-sm">
              The employee signs first. Select only representatives authorized for this employer. Each signer
              must verify their email.
            </p>
            <label className="block font-semibold">
              Countersigner (required)
              <select
                className={field}
                value={first}
                onChange={(e) => {
                  setFirst(e.target.value);
                  setSecond('');
                }}
              >
                <option value="">Select a representative</option>
                {protectedContract && choices?.filter(p => p.preferred && !p.eligible).map(p => (
                  <option key={p.id} value={p.id} disabled>{p.name} · President (on hold)</option>
                ))}
                {available.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {protectedContract && (
              <p role="status" className="text-sm">
                {!choices ? (error || 'Checking employer authority…') :
                  held ? 'On hold. Verify the mandate, account eligibility and email for this corporation or choose an authorized alternate.' :
                  choices.some(p => p.id === first && p.preferred) ? 'President · current mandate verified for this document.' :
                  'Authorized alternate selected.'}
              </p>
            )}
            {first && !held && (
              <label className="block font-semibold">
                Second countersigner (optional)
                <select className={field} value={second} onChange={(e) => setSecond(e.target.value)}>
                  <option value="">None</option>
                  {available
                    .filter((p) => p.id !== first)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </>
        )}
        <p className="bg-amber-50 text-amber-950 p-3 rounded-xl">
          On hold. Saving requires a second review. No email, Telegram or employee request will be sent.
        </p>
        <button
          className={primary}
          disabled={held || (mode === 'agreement' && !first)}
          onClick={async () => {
            setBusy(true);
            try {
              done(
                await signing<string>('prepare', {
                  copy: copy.id,
                  rev: copy.rev,
                  mode,
                  otp_required: batch.otp_required,
                  counters: [first, second].filter(Boolean),
                }),
              );
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Save for review
        </button>
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </div>
  );
}
type Ink = number[][][];
function InkPad({ ink, change }: { ink: Ink; change: (next: Ink) => void }) {
  const drawing = useRef<number | null>(null);
  function pt(e: React.PointerEvent<SVGSVGElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(0, Math.min(480, Math.round(((e.clientX - b.left) / b.width) * 480))),
      Math.max(0, Math.min(140, Math.round(((e.clientY - b.top) / b.height) * 140))),
    ];
  }
  return (
    <div>
      <div className="flex items-center justify-between">
        <b>Draw your signature (optional)</b>
        <button className="underline text-sm" onClick={() => change([])}>
          Clear
        </button>
      </div>
      <svg
        viewBox="0 0 480 140"
        aria-label="Draw signature"
        className="block w-full max-w-lg rounded-xl border bg-slate-50 touch-none"
        onPointerDown={(e) => {
          if (drawing.current !== null || ink.length >= 60) return;
          drawing.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          change([...ink, [pt(e)]]);
        }}
        onPointerMove={(e) => {
          if (drawing.current !== e.pointerId || !ink.length || ink.flat().length >= 2450) return;
          change([...ink.slice(0, -1), [...ink[ink.length - 1], pt(e)]]);
        }}
        onLostPointerCapture={() => (drawing.current = null)}
      >
        {ink.map((l, i) => (
          <polyline
            key={i}
            points={l.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="#123456"
            strokeWidth={2}
          />
        ))}
      </svg>
    </div>
  );
}
export function SignatureView({ request, exit }: { request: string; exit: () => void }) {
  const [d, set] = useState<Request>(),
    [url, setUrl] = useState(''),
    [error, err] = useState(''),
    [busy, lock] = useState(false),
    [message, note] = useState(''),
    [code, pin] = useState(''),
    [typed, name] = useState(''),
    [ink, draw] = useState<Ink>([]),
    [consent, check] = useState(false),
    [sent, emailed] = useState(false),
    [reviewed, review] = useState(false);
  const mutex = useRef(false);
  async function run(task: () => Promise<void>) {
    if (mutex.current) return;
    mutex.current = true;
    lock(true);
    err('');
    try {
      await task();
    } catch (e) {
      err((e as Error).message);
    } finally {
      lock(false);
      mutex.current = false;
    }
  }
  async function refresh() {
    const row = await signing<Request>('read', { request });
    set(row);
    check(false);
    note('');
    name('');
    draw([]);
    pin('');
    emailed(false);
    review(false);
    return row;
  }
  useEffect(() => {
    void run(async () => {
      await refresh();
    });
  }, [request]);
  useEffect(() => {
    let alive = true,
      link = '';
    setUrl('');
    if (d?.pdf)
      void (async () => {
        try {
          const b = bytes(d.pdf!);
          await verifyPdf(b);
          if (alive) {
            link = asUrl(b);
            setUrl(link);
          }
        } catch {
          if (alive) err('PDF could not be verified. Contact HR.');
        }
      })();
    return () => {
      alive = false;
      if (link) URL.revokeObjectURL(link);
    };
  }, [d?.pdf]);
  const action = (kind: string, args: object = {}) =>
    run(async () => {
      const result = await signing(kind, { request, ...args });
      if (!result) throw Error('Code invalid or expired. Check the latest code or request a new one.');
      if (kind === 'cancel') {
        exit();
        return;
      }
      const latest = await refresh();
      if (['sign', 'acknowledge'].includes(kind) && latest.state === 'Complete')
        await server('document-pdf', request);
    });
  return (
    <section className={box} style={{ colorScheme: 'light', overflowWrap: 'anywhere' }}>
      <button className="underline" disabled={busy} onClick={exit}>
        Back to documents
      </button>
      {busy && <p role="status">Checking request…</p>}
      {d && (
        <fieldset disabled={busy} className="space-y-4 min-w-0">
          <div className="flex flex-wrap gap-2 text-sm font-bold">
            <span className="rounded-lg px-3 py-2 bg-teal-50 text-teal-900">
              {d.category} · {requirement(d)}
            </span>
            <span className="rounded-lg px-3 py-2 bg-slate-100">{requestStatus(d)}</span>
          </div>
          <p className="font-semibold text-sm">{d.employer}</p>
          <h2 className="text-2xl font-bold">{d.title}</h2>
          <p>Prepared for {d.person}</p>
          {d.signedByMe && d.state === 'Signing' && (
            <p className="rounded-lg bg-teal-50 p-3 text-teal-900">
              Your signature is recorded. Waiting for the next countersigner.
            </p>
          )}
          {d.state === 'Declined' && <p className="rounded-lg bg-amber-50 p-3">This request was declined.</p>}
          {d.body && <article className="whitespace-pre-wrap rounded-lg border p-4">{d.body}</article>}
          {url && (
            <>
              <iframe className="w-full h-96 border" title="Review original PDF" src={url} />
              <a className="underline block" href={url} download="Original.pdf">
                Download original PDF
              </a>
            </>
          )}
          {d.mode === 'view' ? (
            <div>
              <p>No response required.</p>
              {d.body && (
                <a
                  href={'data:text/plain;charset=utf-8,' + encodeURIComponent(d.body)}
                  download="My-document.txt"
                  className="underline"
                >
                  Download document
                </a>
              )}
            </div>
          ) : (
            <>
              <h3 className="font-bold">{d.otp_required ? 'Signing order' : 'Receipt only'}</h3>
              {d.steps.map((t) => (
                <div className="border-l-2 border-teal-600 pl-3" key={t.position}>
                  <b>
                    {t.position}. {t.name}
                  </b>{' '}
                  ·{' '}
                  {t.acknowledged
                    ? date(t.acknowledged)
                    : t.signed
                      ? date(t.signed)
                      : t.position === 1
                        ? 'Employee'
                        : 'Countersigner'}
                  <p className="text-sm">{t.statement}</p>
                </div>
              ))}
            </>
          )}
          {d.notes.map((m, i) => (
            <p key={i} className="bg-slate-50 p-3 rounded-lg">
              <b className="capitalize">{m.kind}</b> · {date(m.at)}
              <br />
              {m.message}
            </p>
          ))}
          {['Draft', 'Reviewed'].includes(d.state) && (
            <p className="bg-amber-50 p-3 rounded-lg font-semibold">
              {d.allowed
                ? 'Authorized for one manual release'
                : 'On hold. Employee access and email codes are locked.'}
            </p>
          )}
          {!d.valid && d.state !== 'Complete' && <p>Review no longer current. Please contact HR.</p>}
          {d.state === 'Draft' && d.reviewer && d.valid && (!d.pdf || url) && (
            <>
              <label className="block">
                <input type="checkbox" checked={reviewed} onChange={(e) => review(e.target.checked)} /> I
                checked the document type, verification, original, employer, recipients and signing authority
                where applicable.
              </label>
              <button
                className={primary}
                disabled={!reviewed}
                onClick={() => action('review', { checked: 'yes' })}
              >
                Approve and keep on hold
              </button>
            </>
          )}
          {d.owner && ['Draft', 'Reviewed'].includes(d.state) && (
            <button
              className={btn}
              onClick={() => {
                if (confirm('Cancel the electronic request and retain the original?')) void action('cancel');
              }}
            >
              Cancel request
            </button>
          )}
          {d.allowed && (
            <button
              className={primary}
              onClick={() => {
                if (confirm('Make this one request available in My Documents?'))
                  void action('activate', { confirm: 'ISSUE ONE' });
              }}
            >
              Release this copy
            </button>
          )}
          {d.state === 'Question' && <p>This request is paused until HR answers.</p>}
          {d.canAct && d.mode === 'receipt' && d.otp_required === false && (!d.pdf || url) && (
            <button
              type="button"
              className={primary}
              onClick={() => action('acknowledge', { statement: d.statement, fingerprint: d.fingerprint })}
            >
              Confirm receipt only
            </button>
          )}
          {(d.canAct || d.canAnswer) && (
            <div className="space-y-2">
              <label className="block font-semibold">
                {d.canAct ? 'Question or reason for declining' : 'HR response'}
                <textarea
                  maxLength={1200}
                  className={field}
                  value={message}
                  onChange={(e) => note(e.target.value)}
                />
              </label>
              <p className="text-sm">Visible to HR and participants in this request.</p>
              <div className="flex flex-wrap gap-2">
                {d.canAct ? (
                  <>
                    <button
                      disabled={!message.trim()}
                      className={btn}
                      onClick={() => action('question', { message })}
                    >
                      Ask HR and pause
                    </button>
                    <button
                      disabled={!message.trim()}
                      className={btn}
                      onClick={() => {
                        if (confirm('Decline this request?')) void action('decline', { message });
                      }}
                    >
                      {d.otp_required ? 'Decline to sign' : 'Decline receipt'}
                    </button>
                  </>
                ) : (
                  <button
                    className={btn}
                    disabled={!message.trim()}
                    onClick={() => action('answer', { message })}
                  >
                    Answer and resume
                  </button>
                )}
              </div>
            </div>
          )}
          {d.canAct && d.otp_required && (!d.pdf || url) && (
            <div className="space-y-4 border-t pt-5">
              <h3 className="text-lg font-bold">Sign electronically</h3>
              <label className="block">
                Type your full name as your signature · <b>{d.signer}</b>
                <input
                  autoComplete="off"
                  className={field}
                  value={typed}
                  onChange={(e) => name(e.target.value)}
                />
              </label>
              <InkPad ink={ink} change={draw} />
              <label className="block">
                <input type="checkbox" checked={consent} onChange={(e) => check(e.target.checked)} /> I choose
                to sign electronically. {d.statement}
              </label>
              <button
                className={btn}
                disabled={!consent || typed.trim() !== d.signer}
                onClick={() =>
                  run(async () => {
                    await server('document-code', request);
                    emailed(true);
                    pin('');
                  })
                }
              >
                {sent ? 'Request another code' : 'Email verification code'}
              </button>
              {sent && (
                <>
                  <label className="block">
                    Six-digit code sent to your verified email. Valid for 10 minutes.
                    <input
                      className={field}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={code}
                      maxLength={6}
                      onChange={(e) => pin(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={!consent || typed.trim() !== d.signer || !/^\d{6}$/.test(code)}
                    className={primary}
                    onClick={() => {
                      const lines = ink.filter((l) => l.length > 1);
                      void action('sign', {
                        typed,
                        code,
                        statement: d.statement,
                        consent: 'yes',
                        fingerprint: d.fingerprint,
                        ...(lines.length ? { ink: lines } : {}),
                      });
                    }}
                  >
                    {d.mode === 'receipt' ? 'Sign for receipt only' : 'Sign agreement'}
                  </button>
                </>
              )}
            </div>
          )}
          {d.state === 'Complete' && (
            <button
              className={primary}
              onClick={() =>
                run(async () => {
                  await server('document-pdf', request);
                  const { final } = await signing<{ final: string }>('packet', { request });
                  const a = document.createElement('a');
                  const link = asUrl(bytes(final));
                  a.href = link;
                  a.download = d.otp_required ? 'Signed-document.pdf' : 'Receipt.pdf';
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(link), 30000);
                })
              }
            >
              {d.otp_required ? 'Download signed PDF' : 'Download receipt PDF'}
            </button>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-red-800 font-semibold">
          {error}
        </p>
      )}
    </section>
  );
}
