import React, { useEffect, useState } from 'react';
import { supabase } from '../../services/supabaseClient';
import { AccessError, encodePdf, verifyPdf, type Batch, type Copy } from './service';
import { privateNotice } from '../rsvp/format';

const outcomes = {
  signed: 'Signed in person',
  unsigned: 'Received without signing',
  refused: 'Refused delivery',
  absent: 'Absent',
};
type Outcome = keyof typeof outcomes;
type Attempt = {
  id: string;
  outcome: Outcome;
  occurred: string;
  received?: string;
  representative: string;
  place: string;
  witness1?: string;
  witness2?: string;
  notes?: string;
  scan: boolean;
  actor: string;
  recorded: string;
};
type Tracking = {
  mode: string;
  copy: string;
  outcome: Outcome;
  delivery: string;
  released?: string;
  opened?: string;
  acknowledged?: string;
};
type RecordView = Tracking & {
  otp_required: boolean;
  item: Copy;
  allowed: boolean;
  linked: boolean;
  history: Attempt[];
};
const fmt = (s: string) =>
  new Date(s).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });
const panel = 'bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4 min-w-0';
const input =
  'block w-full min-w-0 bg-white border border-slate-300 rounded-xl px-3 py-2.5 mt-1 text-slate-900';
const green = 'bg-teal-700 text-white font-semibold px-4 py-3 rounded-xl disabled:opacity-50';
const secondary = 'font-semibold text-sm text-teal-800 underline';
async function work<T>(action: string, args: object): Promise<T> {
  const { data, error } = await supabase.rpc('doc_handover', { action, args });
  if (error?.code === '42501') throw new AccessError('Access unavailable for this record.');
  if (error)
    throw Error(error.code === 'P0001' ? error.message : 'Check the latest service record before retrying.');
  return data as T;
}
export async function tracking(batch: string) {
  return work<Tracking[]>('summary', { batch });
}
export function ServiceStatus({ record }: { record?: Tracking }) {
  if (!record) return null;
  const follow =
    (['absent', 'refused'].includes(record.outcome) ||
      (record.outcome === 'unsigned' && record.mode !== 'view')) &&
    !record.acknowledged;
  return (
    <p className={'text-xs font-bold mt-1 ' + (follow ? 'text-amber-800' : 'text-teal-800')}>
      {outcomes[record.outcome]} / {record.delivery}
      {record.acknowledged ? ' / Receipt confirmed' : follow ? ' / HR follow-up' : ''}
    </p>
  );
}
export function Handover({
  batch,
  copy,
  owner,
  exit,
}: {
  batch: Batch;
  copy: string;
  owner: boolean;
  exit: () => void;
}) {
  const [record, setRecord] = useState<RecordView>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false),
    [outcome, setOutcome] = useState<Outcome | ''>(''),
    [scan, setScan] = useState(''),
    [seen, setSeen] = useState(false);
  const target = { batch: batch.id, copy };
  const reload = () => work<RecordView>('read', target);
  useEffect(() => {
    let current = true;
    reload()
      .then((x) => {
        if (current) setRecord(x);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [copy, batch.id]);
  useEffect(
    () => () => {
      if (scan) URL.revokeObjectURL(scan);
    },
    [scan],
  );
  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      await task();
    } catch (e) {
      if (e instanceof AccessError) {
        setRecord(undefined);
        setScan('');
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const latest = record?.history[0];
  const receipt = outcome === 'signed' || outcome === 'unsigned';
  const notice = privateNotice(batch.employer);
  const writable = owner && record?.item.status === 'Reviewed' && !record.released;
  const base = { ...target, previous: latest?.id, rev: record?.item.rev };
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <button className={secondary} onClick={exit}>
        Back to batch
      </button>
      <h2 className="text-2xl font-bold">Record in-person service</h2>
      {error && (
        <p role="alert" className="bg-red-50 text-red-900 p-3 rounded-lg">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="bg-teal-50 text-teal-900 p-3 rounded-lg">
          Service record saved. Nothing sent or scheduled.
        </p>
      )}
      {!record && !error && <p>Loading record…</p>}
      {record && (
        <>
          <p>
            {record.item.name} / {record.item.number} / {batch.title}
          </p>
          <div className="grid lg:grid-cols-5 gap-4 items-start">
            <section className={panel + ' lg:col-span-3'}>
              <h3 className="font-bold text-lg">Paper receipt</h3>
              {!writable ? (
                <p>
                  {record.released
                    ? 'Released copy. Service history is locked.'
                    : owner
                      ? 'Complete employer confirmation and independent review first.'
                      : 'Read-only reviewer access.'}
                </p>
              ) : (
                <form
                  className="space-y-4 text-sm font-semibold"
                  key={latest?.id || 'first'}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fields = new FormData(e.currentTarget);
                    const file = fields.get('scan') as File;
                    const asTime = (k: string) =>
                      fields.get(k) ? String(fields.get(k)) + ':00+08:00' : undefined;
                    void run(async () => {
                      const pdf = file?.size ? await encodePdf(file) : undefined;
                      await work('record', {
                        ...base,
                        outcome,
                        occurred: asTime('occurred'),
                        received: asTime('received'),
                        place: fields.get('place'),
                        representative: fields.get('representative'),
                        witness1: fields.get('witness1'),
                        witness2: fields.get('witness2'),
                        notes: fields.get('notes'),
                        scan: pdf,
                      });
                      setRecord(await reload());
                      setOutcome('');
                      setSaved(true);
                      setSeen(false);
                    });
                  }}
                >
                  <label className="block">
                    Outcome
                    <select
                      name="outcome"
                      className={input}
                      required
                      value={outcome.trim()}
                      onChange={(e) => setOutcome(e.target.value as Outcome)}
                    >
                      <option value="">Choose an outcome</option>
                      {Object.entries(outcomes).map(([key, label]) => (
                        <option value={key} key={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    Service or attempt time (Manila)
                    <input name="occurred" type="datetime-local" required className={input} />
                  </label>
                  {receipt && (
                    <label className="block">
                      Time received (Manila)
                      <input name="received" type="datetime-local" required className={input} />
                    </label>
                  )}
                  <label className="block">
                    Place
                    <input name="place" className={input} maxLength={200} required />
                  </label>
                  <label className="block">
                    Served by
                    <input name="representative" className={input} maxLength={150} required />
                  </label>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {['witness1', 'witness2'].map((name, i) => (
                      <label key={name}>
                        Witness {i + 1}
                        <input
                          name={name}
                          className={input}
                          required={!i && ['refused', 'unsigned'].includes(outcome)}
                          maxLength={150}
                        />
                      </label>
                    ))}
                  </div>
                  <label className="block">
                    {latest ? 'Reason for correction or new attempt' : 'HR notes'}
                    <textarea
                      className={input}
                      name="notes"
                      maxLength={1200}
                      required={!!latest || outcome !== 'signed'}
                    />
                  </label>
                  <label className="block">
                    Attach {outcome === 'signed' ? 'signed receipt' : 'supporting evidence'} (PDF, up to 5 MB)
                    <input
                      type="file"
                      name="scan"
                      accept=".pdf"
                      className={input}
                      required={outcome === 'signed'}
                    />
                  </label>
                  <p className="font-normal text-slate-600">
                    Witnesses, notes and scans stay with HR. Saving adds a new entry and preserves prior
                    attempts.
                  </p>
                  <button className={green}>Save service record</button>
                </form>
              )}
            </section>
            <aside className={panel + ' lg:col-span-2 text-sm'}>
              <h3 className="font-bold text-lg">Digital copy</h3>
              <b className="inline-block bg-amber-100 text-amber-900 rounded-lg px-3 py-1">
                {record.released ? 'Released' : 'On hold'}
              </b>
              <p className="font-bold">{batch.employer}</p>
              <p>
                {record.linked
                  ? 'Private Telegram connected'
                  : 'No private Telegram connection. HR follow-up needed.'}
              </p>
              {latest && (
                <p className="bg-teal-50 rounded-xl p-3">
                  {latest.outcome === 'signed'
                    ? 'Copy only. No second signature.'
                    : latest.outcome === 'unsigned'
                      ? record.otp_required
                        ? 'Release blocked. Record a signed handover or prepare a new electronic request.'
                        : record.mode === 'view'
                          ? 'View and download only.'
                          : 'One-click receipt only.'
                      : 'HR follow-up required. Release blocked.'}
                </p>
              )}
              <div className="rounded-xl bg-teal-50 p-3 space-y-2">
                <b className="text-xs text-teal-900">HR Notices / Preview</b>
                <div className="bg-white rounded-xl p-3 space-y-3">
                  <b>{record.item.employer}</b>
                  <p className="font-bold">{notice.heading}</p>
                  <p>{notice.message}</p>
                  <p>{notice.help}</p>
                  <p className="border-t pt-2 text-blue-700 font-semibold">{notice.button} ↗</p>
                </div>
              </div>
              {record.released ? (
                <div>
                  Released {fmt(record.released)} / Telegram {record.delivery}
                  <p>{record.opened ? 'Opened ' + fmt(record.opened) : 'Unopened'}</p>
                  {record.acknowledged && <p>Receipt confirmed {fmt(record.acknowledged)}</p>}
                </div>
              ) : record.allowed ? (
                <>
                  <label className="block">
                    <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} /> I
                    verified this recipient, the meeting and the alert above.
                  </label>
                  <button
                    className={green}
                    disabled={!seen}
                    onClick={() => {
                      if (confirm('Release only this copy to ' + record.item.name + ' now?'))
                        void run(async () => {
                          await work('release', { ...base, confirm: 'RELEASE ONE' });
                          setRecord(await reload());
                        });
                    }}
                  >
                    Release this copy
                  </button>
                </>
              ) : (
                <p>Employee delivery is locked. There is no scheduled release.</p>
              )}
            </aside>
          </div>
          <section className={panel}>
            <h3 className="font-bold text-lg">Service history</h3>
            {!latest && <p>No handover recorded.</p>}
            {record.history.map((h) => (
              <article key={h.id} className="border-t py-3 text-sm space-y-2">
                <b>
                  {outcomes[h.outcome]} / {fmt(h.occurred)} Manila
                </b>
                <p>
                  {h.place} / Served by {h.representative}
                </p>
                {h.received && <p>Received {fmt(h.received)}</p>}
                {(h.witness1 || h.witness2) && (
                  <p>Witnesses — {[h.witness1, h.witness2].filter(Boolean).join(', ')}</p>
                )}
                {h.notes && <p>{h.notes}</p>}
                <p>
                  Recorded by {h.actor} on {fmt(h.recorded)}
                </p>
                {h.scan && (
                  <button
                    className={secondary}
                    onClick={() =>
                      void run(async () => {
                        const encoded = await work<string>('evidence', { ...target, attempt: h.id });
                        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
                        await verifyPdf(bytes);
                        setScan(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })));
                      })
                    }
                  >
                    View internal scan
                  </button>
                )}
              </article>
            ))}
            {scan && (
              <>
                <button className={secondary} onClick={() => setScan('')}>
                  Close scan
                </button>
                <iframe title="Internal scan" src={scan} className="w-full h-96" />
              </>
            )}
          </section>
        </>
      )}
    </fieldset>
  );
}
