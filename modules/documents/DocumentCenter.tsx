import AssignmentReview from './AssignmentReview';
import { PanReviewQueue } from './PanDocuments';
import Evidence, { PreviewCode } from './Evidence';
import { PrepareSignature, SignatureView, signing, requestStatus, type Summary } from './Signing';
import { Handover, ServiceStatus, tracking } from './Handover';
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import {
  AccessError,
  requirement,
  type Policy,
  call,
  eligible,
  encodePdf,
  matchFiles,
  verifyPdf,
  type Copy,
  type Home,
  type Preview,
  type ContractTerms,
  type Detail,
  type Batch,
  type Person,
  type Label,
  type Template,
} from './service';

const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 shadow-sm';
const btn = 'rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed ';
const primary = btn + 'bg-teal-700 hover:bg-teal-800 text-white';
const secondary = btn + 'border border-slate-300 text-slate-800 hover:bg-slate-100';
const heading = 'font-bold text-xl tracking-tight text-slate-950';
const field = 'block mt-1 rounded-lg border border-slate-300 bg-white text-slate-900 p-2.5 w-full min-w-0';
const row = 'flex gap-3 flex-wrap items-center justify-between';
const badge = 'inline-block rounded-lg px-2.5 py-1 text-xs font-bold bg-amber-100 text-amber-900';
const note = 'text-sm text-slate-600';

type Run = (task: () => Promise<void>) => void;
function Options({ items }: { items: Label[] }) {
  return (
    <>
      <option value="">Select…</option>
      {items.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </>
  );
}
function PolicyField({ policies, initial }: { policies: Policy[]; initial: string }) {
  const [type, setType] = useState(initial);
  const [extra, setExtra] = useState(false);
  const rule = policies.find((r) => r.id === type);
  return (
    <section className="space-y-3">
      <label className="block font-semibold">
        Document type
        <select
          className={field}
          name="document_type"
          required
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setExtra(false);
          }}
        >
          <option value="">Choose a document type</option>
          {(['agreement', 'receipt', 'view'] as const).map((mode) => (
            <optgroup
              key={mode}
              label={{ agreement: 'Agreements', receipt: 'Receipt only', view: 'Private copies' }[mode]}
            >
              {policies
                .filter((r) => r.mode === mode)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      {rule && (
        <div
          className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-950 space-y-2 text-sm"
          aria-live="polite"
        >
          <b>{requirement({ mode: rule.mode, otp_required: rule.mode === 'agreement' || extra })}</b>
          <p>
            {rule.mode === 'agreement'
              ? 'Each person signing electronically must enter a code sent to their verified email.'
              : rule.mode === 'view'
                ? 'No acknowledgment, signature or reminder.'
                : 'Confirming receipt does not mean accepting terms.'}
          </p>
          {rule.mode === 'receipt' && (
            <label className="flex gap-2 items-start font-semibold">
              <input
                type="checkbox"
                name="extra_otp"
                value="true"
                className="mt-1"
                checked={extra}
                onChange={(e) => setExtra(e.target.checked)}
              />
              Require an email code and signature for this receipt
            </label>
          )}
          <p className={note}>
            The type and verification apply to every copy and lock when you save. For a document signed in
            person, record the handover and attach the scan.
          </p>
        </div>
      )}
    </section>
  );
}
function AddCopies({
  people,
  templates,
  save,
}: {
  people: Person[];
  templates: Template[];
  save: (entries: { p: Person; file?: File; template?: string }[]) => void;
}) {
  const [mode, setMode] = useState('pdf'),
    [files, setFiles] = useState<File[]>([]),
    [ids, setIds] = useState<string[]>([]),
    [template, setTemplate] = useState(''),
    [search, setSearch] = useState('');
  const valid = people.filter(eligible);
  const blocked = people.filter((p) => !eligible(p));
  const matches = matchFiles(files, valid);
  const selected = ids.map((id) => valid.find((p) => p.id === id));
  const ok =
    mode === 'pdf'
      ? files.length > 0 &&
        matches.every(
          (x, i) => selected[i] && /\.pdf$/i.test(x.file.name) && x.file.size > 0 && x.file.size <= 5242880,
        )
      : !!template && !!ids.length && selected.every(Boolean);
  const unique = new Set(ids).size === ids.length;
  return (
    <section className={card}>
      <div className={row}>
        <h3 className={heading}>Add private copies</h3>
        <select
          aria-label="Document source"
          className="bg-white rounded-lg p-2 border"
          value={mode}
          onChange={(e) => {
            setMode(e.target.value);
            setFiles([]);
            setIds([]);
          }}
        >
          <option value="pdf">Individual PDFs</option>
          <option value="template">Saved template</option>
        </select>
      </div>
      {!!blocked.length && (
        <details className="rounded-lg bg-amber-50 text-sm p-3 text-amber-900">
          <summary className="cursor-pointer font-semibold">
            {blocked.length} unavailable for this batch
          </summary>
          {blocked.map((p) => (
            <p key={p.id} className="pt-2">
              {p.name} —{' '}
              {!p.number?.trim()
                ? 'Missing employee number'
                : !p.unique_number
                  ? 'Duplicate employee number'
                  : p.state}
            </p>
          ))}
        </details>
      )}
      {!valid.length ? (
        <p>No eligible recipients remain. Check the employer registry and employee numbers.</p>
      ) : (
        <>
          {mode === 'pdf' ? (
            <>
              <p className={note}>
                Choose one PDF per employee, up to 5 MB each. Name each file with its exact employee number,
                for example EMP001.pdf. Keep the combined packet out of this uploader.
              </p>
              <input
                type="file"
                multiple
                accept=".pdf"
                aria-label="Choose PDFs"
                className="max-w-full w-full rounded-xl border border-dashed border-teal-400 bg-teal-50 p-4 text-sm"
                onChange={(e) => {
                  const a = Array.from(e.target.files || []);
                  setFiles(a);
                  setIds(matchFiles(a, valid).map((x) => x.person?.id || ''));
                }}
              />
              {matches.map(({ file, person }, i) => (
                <div className="text-sm rounded-lg border p-3" key={i}>
                  <b className="block break-all">{file.name}</b>
                  {file.size > 5242880 || !file.size || !/\.pdf$/i.test(file.name) ? (
                    <span role="alert">Choose a nonempty PDF up to 5 MB.</span>
                  ) : person ? (
                    <span className="text-teal-800">
                      {person.name} / {person.number} / {person.state}
                    </span>
                  ) : (
                    <span role="alert" className="text-red-800">
                      No unique match. Check the employer, employee number and existing copies.
                    </span>
                  )}
                </div>
              ))}
              {files.length > 0 && (
                <p className={note}>
                  Verify each filename and selected employee. Open each saved preview to check every page.
                </p>
              )}
            </>
          ) : (
            <>
              <label className="block">
                Employer template
                <select className={field} value={template} onChange={(e) => setTemplate(e.target.value)}>
                  <Options items={templates.map((t) => ({ id: t.id, name: t.title }))} />
                </select>
              </label>
              {!templates.length && <p>Create a template for this employer under Private templates first.</p>}
              <p className="whitespace-pre-wrap text-sm">{templates.find((t) => t.id === template)?.body}</p>
              <input
                className={field}
                placeholder="Find by name or employee number"
                aria-label="Find employee"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="max-h-64 overflow-auto">
                {valid
                  .filter((p) => (p.name + ' ' + p.number).toLowerCase().includes(search.toLowerCase()))
                  .map((p) => (
                    <label key={p.id} className="flex items-start gap-3 p-2 border-b">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={ids.includes(p.id)}
                        onChange={(e) =>
                          setIds(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))
                        }
                      />
                      {p.name} / {p.number} / {p.state}
                    </label>
                  ))}
              </div>
            </>
          )}
          {!unique && ids.every(Boolean) && <p role="alert">Choose a different employee for each file.</p>}
          <button
            className={primary}
            disabled={!ok || !unique}
            onClick={() =>
              save(selected.map((p, i) => (mode === 'pdf' ? { p: p!, file: files[i] } : { p: p!, template })))
            }
          >
            Save private drafts ({selected.filter(Boolean).length})
          </button>
        </>
      )}
    </section>
  );
}
export function EmployeePreview({
  data,
  batch,
  exit,
  approve,
}: {
  data: Preview;
  batch: Batch;
  exit: () => void;
  approve: (terms?: ContractTerms & { verified: boolean }) => void;
}) {
  const [terms, setTerms] = useState<ContractTerms>({
    position: '', basic: '', basis: 'monthly', effective: '', annexes: '',
  });
  const locked = data.snapshot;
  const ready = !data.protectedContract || (!locked && terms.position.trim().length >= 2 &&
    terms.annexes.trim().length >= 2 && /^[0-9]{1,12}([.][0-9]{1,2})?$/.test(terms.basic) &&
    Number(terms.basic) > 0 && !!terms.effective);
  const bind = (key: keyof ContractTerms) => ({
    value: terms[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setChecked(false);
      setTerms({ ...terms, [key]: e.target.value });
    },
  });
  const [url, setUrl] = useState(''),
    [pages, setPages] = useState(0),
    [error, setError] = useState(''),
    [checked, setChecked] = useState(false);
  useEffect(() => {
    let current = true,
      link = '';
    if (data.pdf)
      void (async () => {
        try {
          const bytes = Uint8Array.from(atob(data.pdf!), (x) => x.charCodeAt(0));
          const pages = await verifyPdf(bytes);
          if (current) {
            link = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            setPages(pages);
            setUrl(link);
          }
        } catch {
          if (current) setError('Unable to preview this PDF. Replace it before review.');
        }
      })();
    return () => {
      current = false;
      if (link) URL.revokeObjectURL(link);
    };
  }, [data]);
  return (
    <section className={card}>
      <div className={row}>
        <span className={badge}>Employee preview only</span>
        <button className={secondary} onClick={exit}>
          Back to batch
        </button>
      </div>
      <div className="rounded-xl bg-teal-50 p-4">
        <p className="text-xs font-bold text-teal-800">FROM YOUR EMPLOYER</p>
        <b>{data.item.employer}</b>
        <h2 className="text-2xl font-bold my-2">{batch.title}</h2>
        <p>
          {data.item.name} / {data.item.number}
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      {data.body && (
        <article className="whitespace-pre-wrap break-words rounded-lg border p-6">{data.body}</article>
      )}
      {url && (
        <>
          <div className={row}>
            <span>
              {pages} {pages === 1 ? 'page' : 'pages'}
            </span>
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="font-bold text-teal-800 underline"
            >
              Open full PDF
            </a>
          </div>
          <iframe
            className="w-full rounded-lg border bg-white"
            style={{ height: '58vh' }}
            title="Private PDF"
            src={url}
          />
        </>
      )}
      <div className={note}>
        HR review / {data.item.status} · {batch.category} · {requirement(batch)}
      </div>
      {data.protectedContract && (
        <section className="space-y-3 rounded-xl bg-slate-50 p-4 text-slate-900 min-w-0">
          <h3 className="font-bold">Private contract record · HR only</h3>
          {locked ? (
            <div className="space-y-1">
              <p>{locked.position} · PHP {locked.basic} {locked.basis} · Effective {locked.effective}</p>
              <p className="break-words">Annexes · {locked.annexes}</p>
              <p className="break-all text-xs">Locked {locked.recorded} · SHA-256 {locked.fingerprint}</p>
            </div>
          ) : data.token ? (
            <>
              <p>Transcribe the exact terms from this copy. Every annex must be inside the same PDF or text.
                These fields do not change what the employee signs. Replace incomplete copies before review.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>Position<input className={field} maxLength={160} {...bind('position')} /></label>
                <label>Effective date<input type="date" className={field} {...bind('effective')} /></label>
                <label>Basic pay (PHP)<input inputMode="decimal" className={field} {...bind('basic')} /></label>
                <label>Pay period<select className={field} {...bind('basis')}>
                  <option value="monthly">Monthly</option><option value="daily">Daily</option>
                  <option value="hourly">Hourly</option>
                </select></label>
              </div>
              <label className="block">Annex titles and page numbers, or None
                <input className={field} maxLength={600} {...bind('annexes')} />
              </label>
            </>
          ) : <p>Awaiting independent review.</p>}
          <details><summary>Signed versions visible to you ({data.versions?.length ?? 0})</summary>
            {data.versions?.map(v => <p className="break-all text-sm" key={v.signed}>
              {v.type.replace(/_/g,' ')} · Effective {v.date} · Signed {v.signed} · SHA-256 {v.hash}
            </p>)}
          </details>
        </section>
      )}
      {data.token && !locked && (url || data.body) && (
        <>
          <label className="flex gap-3">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I
            checked the document type, verification, employer, employee number and every page. This copy
            belongs only to the named recipient.
            {data.protectedContract && ' I verified the pay, position, date and all embedded annexes against this copy.'}
          </label>
          <button disabled={!checked || !ready} className={primary}
            onClick={() => approve(data.protectedContract ? { ...terms, verified: checked } : undefined)}>
            Confirm review and keep on hold
          </button>
        </>
      )}
    </section>
  );
}
export default function DocumentCenter() {
  const { user } = useAuth();
  return user?.id ? <Workspace key={user.id} viewer={user.id} /> : null;
}
export function Workspace({ viewer }: { viewer: string }) {
  const [requests, listRequests] = useState<Summary[]>([]),
    [signId, openSign] = useState(''),
    [prepare, startSign] = useState<Copy>();
  const [queue, setQueue] = useState<(Summary & { batch: string; name: string })[]>([]);
  const [filter, selectFilter] = useState('All');
  const [serviceId, setServiceId] = useState(''),
    [history, setHistory] = useState<Awaited<ReturnType<typeof tracking>>>([]);
  const [home, setHome] = useState<Home>(),
    [detail, setDetail] = useState<Detail>(),
    [tab, setTab] = useState(
      new URLSearchParams(window.location.search).get('new') === 'contract' ? 'New document' : 'Batches',
    ),
    [initialType, setInitialType] = useState(
      new URLSearchParams(window.location.search).get('new') === 'contract' ? 'employment_contract' : '',
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [preview, setPreview] = useState<Preview>(),
    [adding, setAdding] = useState(false),
    [query, setQuery] = useState('');
  const locked = useRef(false),
    alive = useRef(true);
  const run: Run = async (task) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await task();
    } catch (e) {
      if (e instanceof AccessError) {
        setHome(undefined);
        setDetail(undefined);
        setPreview(undefined);
      }
      setError(e instanceof Error ? e.message : 'Unable to complete request.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  async function reload(id?: string) {
    const next = await call<Home>('list');
    if (next.viewer !== viewer) throw new AccessError('Account changed. Reopen the workspace.');
    const d = id ? await call<Detail>('detail', { batch: id }) : undefined;
    const records = id && !d?.archived ? await tracking(id) : [];
    listRequests(id ? await signing<Summary[]>('summary', { batch: id }) : []);
    openSign('');
    startSign(undefined);
    setHistory(records);
    setServiceId('');
    setHome(next);
    setDetail(d);
    setPreview(undefined);
    setAdding(false);
    setQuery('');
  }
  useEffect(() => {
    alive.current = true;
    run(() => reload());
    return () => {
      alive.current = false;
    };
  }, []);
  const batch = home?.batches.find((x) => x.id === detail?.batch);
  const owner = batch?.owner_id === viewer;
  const choose = (tab: string) => {
    setInitialType('');
    setTab(tab);
    setQueue([]);
    selectFilter('All');
    run(async () => {
      await reload();
      if (tab === 'Requests') setQueue(await signing('overview'));
    });
  };
  const released =
    history.filter((h) => h.released).length +
    requests.filter((r) => !['Draft', 'Reviewed'].includes(r.state)).length;
  const reviewed = detail?.copies.filter((c) => c.status === 'Reviewed').length || 0;
  return (
    <main
      className="mx-auto max-w-6xl text-slate-900 bg-slate-50 p-3 sm:p-6 rounded-2xl break-words"
      style={{ colorScheme: 'light', overflowWrap: 'anywhere' }}
    >
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        <div className={row}>
          <div>
            <h2 className="font-bold tracking-tight text-2xl">Documents &amp; Signatures</h2>
            <p className={note}>
              Choose a document type, then prepare private copies for independent review.
            </p>
          </div>
          {home && (
            <button className={primary} onClick={() => choose('New document')}>
              + New document
            </button>
          )}
        </div>
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-3 text-teal-950 text-sm">
          <b>Private workspace.</b> Saving drafts and service records never sends or schedules a message.
        </div>
        {home && <AssignmentReview key={viewer} viewer={viewer} />}
        {home && <PanReviewQueue key={viewer} />}
        {home && (
          <nav className="flex gap-5 flex-wrap border-b border-slate-200">
            {['Batches', 'Requests', 'Private templates', 'Evidence', 'Reminders', 'Archive'].map((x) => (
              <button
                key={x}
                className={
                  'pb-2 font-semibold ' +
                  (x === tab ? 'border-b-2 border-teal-700 text-teal-800' : 'text-slate-600')
                }
                onClick={() => choose(x)}
              >
                {x}
              </button>
            ))}
          </nav>
        )}
        {error && (
          <div role="alert" className="text-red-800 bg-red-50 p-3 rounded-lg">
            {error}{' '}
            <button className="underline" onClick={() => choose('Batches')}>
              Reload workspace
            </button>
          </div>
        )}
        {(busy || status) && (
          <p role="status" className="text-sm font-semibold text-teal-800">
            {status || 'Checking workspace…'}
          </p>
        )}
        {home &&
          !batch &&
          tab === 'Batches' &&
          new URLSearchParams(window.location.search).get('test') === 'email' && <PreviewCode />}
        {home && !batch && (tab === 'Evidence' || tab === 'Reminders') && (
          <Evidence key={tab} reminders={tab === 'Reminders'} />
        )}
        {home && !batch && (tab === 'New document' || tab === 'Private templates') && (
          <>
            <form
              key={tab}
              className={card}
              onSubmit={(e) => {
                e.preventDefault();
                const args = Object.fromEntries(new FormData(e.currentTarget));
                run(async () => {
                  if (tab === 'Private templates') {
                    await call('template', args);
                    await reload();
                    setStatus('Private template saved.');
                    setTab('Batches');
                  } else {
                    const id = await call<string>('create', args);
                    await reload(id);
                    setTab('Batches');
                    setAdding(true);
                  }
                });
              }}
            >
              <h2 className={heading}>
                {tab === 'Private templates' ? 'Create a reusable template' : 'New document batch'}
              </h2>
              {tab === 'New document' && <PolicyField policies={home.policies} initial={initialType} />}
              <label className="block">
                Title
                <input className={field} name="title" required minLength={2} maxLength={140} />
              </label>
              <label className="block">
                Legal employer
                <select className={field} name="entity" required>
                  <Options items={home.companies} />
                </select>
              </label>
              {tab === 'Private templates' ? (
                <>
                  <label className="block">
                    Template text
                    <textarea
                      name="body"
                      required
                      maxLength={30000}
                      className={field}
                      rows={7}
                      placeholder="Dear {{name}}, "
                    />
                  </label>
                  <p className={note}>
                    {
                      'Use {{name}}, {{number}} and {{employer}}. Each draft saves a separate plain-text copy.'
                    }
                  </p>
                </>
              ) : (
                <>
                  <label className="block">
                    Independent reviewer
                    <select name="reviewer" required className={field}>
                      <Options items={home.reviewers} />
                    </select>
                  </label>
                  <p className={note}>
                    Only you and the selected reviewer can access this batch. Neither of you can be a
                    recipient. Start a separate batch for each employer.
                  </p>
                </>
              )}
              <button className={primary}>
                {tab === 'Private templates' ? 'Save template' : 'Create private batch'}
              </button>
            </form>
            {tab === 'Private templates' &&
              home.templates.map((t) => (
                <details key={t.id} className={card}>
                  <summary className="cursor-pointer font-bold">
                    {t.title} / {home.companies.find((e) => e.id === t.entity)?.name}
                  </summary>
                  <p className="whitespace-pre-wrap">{t.body}</p>
                </details>
              ))}
          </>
        )}
        {home && !batch && tab === 'Requests' && (
          <section className={card}>
            <div className={row}>
              <h2 className={heading}>Document requests</h2>
              <select
                aria-label="Filter document requests"
                value={filter}
                className={secondary}
                onChange={(e) => selectFilter(e.target.value)}
              >
                {[
                  'All',
                  'Draft',
                  'Reviewed',
                  'Signing',
                  'Awaiting receipt',
                  'Receipt confirmed',
                  'Question',
                  'Declined',
                  'Complete',
                  'Available',
                ].map((f) => (
                  <option key={f} value={f}>
                    {f} ({queue.filter((q) => f === 'All' || requestStatus(q) === f).length})
                  </option>
                ))}
              </select>
            </div>
            {!queue.length && !busy && (
              <>
                <p>
                  Start a private batch and select its document type. A second reviewer checks each copy
                  before you prepare the request.
                </p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-teal-50 p-4">
                    <b>Receipt only</b>
                    <p className="text-sm mt-1">
                      For notices. Employees confirm receipt without agreeing to terms. For signed paper
                      copies, use Service record instead.
                    </p>
                  </div>
                  <div className="rounded-xl bg-indigo-50 p-4">
                    <b>Agreement</b>
                    <p className="text-sm mt-1">
                      For contracts and addenda. The employee signs first, then up to two authorized
                      representatives countersign.
                    </p>
                  </div>
                </div>
                <p className={note}>
                  Agreements require email verification. Receipts use one click unless HR requires a verified
                  signature. Payslips and COEs are view-only.
                </p>
              </>
            )}
            {queue
              .filter((q) => filter === 'All' || requestStatus(q) === filter)
              .map((q) => (
                <div key={q.id} className={row + ' border-t pt-3'}>
                  <div>
                    <b>
                      {q.name} · {q.title}
                    </b>
                    <p className={note}>
                      {q.employer} / {requirement(q)}
                    </p>
                  </div>
                  <span className={badge}>{requestStatus(q)}</span>
                  <button
                    className={secondary}
                    onClick={() =>
                      run(async () => {
                        await reload(q.batch);
                        setTab('Batches');
                        openSign(q.id);
                      })
                    }
                  >
                    Open request
                  </button>
                </div>
              ))}
          </section>
        )}
        {home && !batch && ['Batches', 'Archive'].includes(tab) && (
          <section className={card}>
            <h2 className={heading}>{tab === 'Batches' ? 'Private batches' : 'Archived batches'}</h2>
            {!home.batches.some((x) => x.archived === (tab === 'Archive')) && (
              <p className={note}>
                {tab === 'Batches'
                  ? 'Start a batch to prepare individual PDFs or personalized copies for review.'
                  : 'No archived batches.'}
              </p>
            )}
            {home.batches
              .filter((x) => x.archived === (tab === 'Archive'))
              .map((x) => (
                <div className={row + ' border-t pt-4'} key={x.id}>
                  <div className="min-w-0">
                    <b>{x.title}</b>
                    <p className={note}>
                      {x.category} · {requirement(x)}
                    </p>
                    <p className={note}>
                      {x.employer} /{' '}
                      {x.owner_id === viewer ? 'Prepared by you' : 'Assigned to you for review'}
                    </p>
                  </div>
                  {
                    <button className={secondary} onClick={() => run(() => reload(x.id))}>
                      {x.archived ? 'View archive' : 'Open batch'}
                    </button>
                  }
                </div>
              ))}
          </section>
        )}
        {home &&
          batch &&
          detail &&
          (signId ? (
            <SignatureView key={signId} request={signId} exit={() => run(() => reload(batch.id))} />
          ) : prepare ? (
            <PrepareSignature
              key={prepare.id}
              protectedContract={detail.protectedContract}
              copy={prepare}
              batch={batch}
              people={home.reviewers}
              exit={() => startSign(undefined)}
              done={openSign}
            />
          ) : batch.archived ? (
            <div className={card}>
              <h2 className={heading}>{batch.title}</h2>
              {!requests.length && <p>No electronic records for this batch.</p>}
              {requests.map((r) => (
                <button key={r.id} className={secondary} onClick={() => openSign(r.id)}>
                  {detail.copies.find((c) => c.id === r.copy)?.name} · {r.state}
                </button>
              ))}
            </div>
          ) : serviceId ? (
            <Handover
              key={serviceId}
              copy={serviceId}
              batch={batch}
              owner={owner}
              exit={() => run(() => reload(batch.id))}
            />
          ) : preview ? (
            <EmployeePreview
              key={preview.item.id}
              data={preview}
              batch={batch}
              exit={() => setPreview(undefined)}
              approve={(terms) =>
                run(async () => {
                  await call('review', {
                    batch: batch.id,
                    copy: preview.item.id,
                    rev: preview.item.rev,
                    token: preview.token,
                    terms,
                    checked: true,
                  });
                  await reload(batch.id);
                  setStatus('Review recorded. The copy remains private.');
                })
              }
            />
          ) : (
            <>
              <section className={card}>
                <div className={row}>
                  <div className="min-w-0">
                    <h2 className={heading}>{batch.title}</h2>
                    <p className="font-semibold text-slate-600">{batch.employer}</p>
                    <p className="text-sm font-semibold text-teal-800 mt-1">
                      {batch.category} · {requirement(batch)}
                    </p>
                  </div>
                  <span className={badge}>{released > 0 ? 'See individual status' : 'On hold'}</span>
                </div>
                <div className="grid grid-cols-3 text-center border-y py-4 divide-x">
                  {[
                    [detail.copies.length, 'Copies'],
                    [reviewed, 'Reviewed'],
                    [released, 'Released'],
                  ].map(([n, label]) => (
                    <div key={label}>
                      <b className="block text-3xl text-teal-700">{n}</b>
                      <span className="text-xs sm:text-sm">{label}</span>
                    </div>
                  ))}
                </div>
                <div className={row}>
                  <span className={note}>Reviewer / {batch.reviewer_name}</span>
                  <button className={secondary} onClick={() => run(() => reload(batch.id))}>
                    Refresh checks
                  </button>
                  {owner && (
                    <button className={primary} onClick={() => setAdding(!adding)}>
                      {adding ? 'Cancel upload' : 'Add copies'}
                    </button>
                  )}
                </div>
              </section>
              {owner && adding && (
                <AddCopies
                  people={detail.people.filter((p) => !detail.copies.some((c) => c.person === p.id))}
                  templates={home.templates.filter((t) => t.entity === batch.entity)}
                  save={(entries) =>
                    run(async () => {
                      let count = 0;
                      try {
                        for (const { p, file, template } of entries) {
                          if (!alive.current) return;
                          setStatus('Saving copy ' + (count + 1) + ' of ' + entries.length + '…');
                          const pdf = file ? await encodePdf(file) : undefined;
                          if (!alive.current) return;
                          await call('add', {
                            batch: batch.id,
                            person: p.id,
                            name: p.name,
                            number: p.number,
                            employer: p.employer,
                            rev: p.rev,
                            template,
                            filename: file?.name,
                            pdf,
                          });
                          count++;
                        }
                      } catch (e) {
                        if (e instanceof AccessError) throw e;
                        await reload(batch.id);
                        throw Error(
                          'Stopped at copy ' +
                            (count + 1) +
                            '. Check the saved list before retrying. ' +
                            (e as Error).message,
                        );
                      }
                      await reload(batch.id);
                      setStatus(count === 1 ? 'One private draft saved.' : count + ' private drafts saved.');
                    })
                  }
                />
              )}
              <section className={card}>
                <div className={row}>
                  <h3 className={heading}>Recipient review</h3>
                  {detail?.protectedContract && <p className={note}>Include all annexes in the same copy.
                    Electronic signing requires a current employer mandate matching the document type
                    or “Employment contracts and addenda”. Paper handover is unavailable for this batch.</p>}
                  <input
                    className="p-2 border bg-white rounded-lg max-w-full"
                    aria-label="Search drafts"
                    placeholder="Name, number or status"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <p className={note}>
                  Confirm the legal employer in Employee Management before review. For a mismatch, remove the
                  old copy and add a corrected one.
                </p>
                {detail.copies
                  .filter((c) =>
                    (c.name + ' ' + c.number + ' ' + c.status).toLowerCase().includes(query.toLowerCase()),
                  )
                  .map((c) => (
                    <div key={c.id} className={row + ' border-t border-slate-200 pt-3'}>
                      <div className="min-w-0 flex-1 basis-44">
                        <b>{c.name}</b>
                        <div className={note}>
                          {c.number} / {c.pdf ? 'PDF' : 'Text'}
                        </div>
                      </div>
                      {!requests.some((s) => s.copy === c.id) && (
                        <ServiceStatus record={history.find((h) => h.copy === c.id)} />
                      )}
                      <span className={c.status === 'Reviewed' ? 'font-bold text-teal-700 text-sm' : badge}>
                        {c.status}
                      </span>
                      <button
                        className={secondary}
                        onClick={() =>
                          run(async () =>
                            setPreview(await call<Preview>('preview', { batch: batch.id, copy: c.id })),
                          )
                        }
                      >
                        Preview as employee
                      </button>
                      {requests
                        .filter((s) => s.copy === c.id)
                        .map((s) => (
                          <button key={s.id} className={secondary} onClick={() => openSign(s.id)}>
                            Request · {requestStatus(s)}
                          </button>
                        ))}
                      {!detail?.protectedContract && !requests.some((s) => s.copy === c.id) && (
                        <button className={secondary} onClick={() => setServiceId(c.id)}>
                          Service record
                        </button>
                      )}
                      {owner &&
                        !history.some((h) => h.copy === c.id) &&
                        !requests.some((s) => s.copy === c.id) &&
                        c.status === 'Reviewed' && (
                          <button className={secondary} onClick={() => startSign(c)}>
                            {batch.otp_required
                              ? 'Prepare e-signature'
                              : batch.mode === 'view'
                                ? 'Prepare private copy'
                                : 'Prepare receipt'}
                          </button>
                        )}
                      {owner &&
                        !requests.some((s) => s.copy === c.id) &&
                        !history.some((h) => h.copy === c.id) && (
                          <button
                            className="text-red-800 text-sm font-semibold"
                            onClick={() => {
                              if (confirm('Remove this copy from review? Its history will be retained.'))
                                run(async () => {
                                  await call('retire', { batch: batch.id, copy: c.id });
                                  await reload(batch.id);
                                });
                            }}
                          >
                            Remove
                          </button>
                        )}
                    </div>
                  ))}
                {!detail.copies.length && <p className={note}>No copies yet.</p>}
              </section>
              {owner && (
                <button
                  className={secondary}
                  onClick={() => {
                    if (confirm('Archive this batch permanently? Previews and changes will be disabled.'))
                      run(async () => {
                        await call('archive', { batch: batch.id });
                        await reload();
                        setTab('Archive');
                      });
                  }}
                >
                  Archive batch
                </button>
              )}
            </>
          ))}
      </fieldset>
    </main>
  );
}
