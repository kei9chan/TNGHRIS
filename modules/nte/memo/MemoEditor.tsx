import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { workflowRpc, phTime } from '../workflow';
import {
  type CaseContext,
  type CaseFile,
  type Person,
  type Memo,
  annexLabel,
  caseSummary,
  createMemo,
  dateLabel,
  decisionText,
  identifiers,
  outcomeLabel,
  outcomes,
  plain,
  priorLabel,
  receiptStatus,
  workflowFields,
} from './model';
import { FormatBar, insertInPart, RichLetter } from './RichLetter';
import { caseFiles, dataUrl, imageData, storeFile } from './files';
import MemoPreview from './MemoPreview';
import SignaturePad, { type SignaturePadRef } from '../../../components/ui/SignaturePad';
import './memo.css';
export default function MemoEditor({
  caseId,
  decision,
  people,
  evidence,
  onSaved,
}: {
  caseId: string;
  decision: any;
  people: Person[];
  evidence: string[];
  onSaved: () => void;
}) {
  const [ctx, setCtx] = useState<CaseContext>(),
    [memo, setMemo] = useState<Memo>(),
    [form, setForm] = useState<Record<string, any>>({ ...decision.review_fields });
  const [files, setFiles] = useState<CaseFile[]>([]),
    [tab, setTab] = useState(''),
    [quote, setQuote] = useState(''),
    [prior, setPrior] = useState(''),
    [relevance, setRelevance] = useState('');
  const [preview, setPreview] = useState<Blob>(),
    [error, setError] = useState(''),
    [info, setInfo] = useState(''),
    [fileError, setFileError] = useState('');
  const [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [retry, setRetry] = useState(0),
    [filePreview, setFilePreview] = useState('');
  const [stamp, setStamp] = useState<string>(decision.updated_at);
  const signature = useRef<SignaturePadRef>(null);
  const editor = useRef<Editor | null>(null),
    lock = useRef(false),
    revision = useRef(0);
  useEffect(() => {
    let live = true;
    setError('');
    workflowRpc('nod_memo_context', { p_nte_id: caseId })
      .then(async (c: CaseContext) => {
        if (!live) return;
        setCtx(c);
        setMemo(createMemo(c, caseId, decision.review_fields || {}));
        try {
          const f = await caseFiles(caseId, c, evidence);
          if (live) setFiles(f);
        } catch (e) {
          if (live) setFileError('Case evidence could not be loaded. Reopen the editor to retry.');
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [caseId, retry]);
  useEffect(
    () => () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    },
    [filePreview],
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function changed() {
    revision.current++;
    setDirty(true);
    setInfo('');
  }
  function patch(v: Partial<Memo>) {
    changed();
    setMemo((m) => (m ? { ...m, signature: undefined, ...v } : m));
  }
  function change(k: string, v: any) {
    changed();
    setMemo((m) => (m ? { ...m, signature: undefined } : m));
    setForm((f) => ({ ...f, [k]: v }));
  }
  async function run(f: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : (e as any)?.message || 'Unable to complete the action.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!ctx || !memo)
    return (
      <div>
        {error ? (
          <p role="alert">
            {error} <button onClick={() => setRetry((x) => x + 1)}>Retry</button>
          </p>
        ) : (
          'Loading case records…'
        )}
      </div>
    );
  const m = memo,
    c = ctx;
  const missing = [
    /\[(?:insert|verify|date|employee|name|specify)[^\]]*\]/i.test(c.details || '') && 'unresolved placeholders in the original NTE',
    !c.issued && 'NTE issuance date',
    !c.service && 'service or acknowledgment',
    !c.position && 'position',
    !m.company && 'legal employer',
    !m.logo && 'company logo',
    !c.details && !c.category && 'allegations',
    !c.number && 'NTE number',
    !c.irNumber && 'incident number',
    c.response && !c.responded && 'response date',
    !c.response && c.responded && 'full explanation',
    !c.response && !c.nonSubmission && 'response or verified non-submission',
  ].filter(Boolean);
  const save = async (action: 'save' | 'submit') => {
    const snapshot = { ...m, doc: editor.current?.getJSON() || m.doc };
    const data = workflowFields(snapshot, form);
    const at = revision.current;
    delete data.employeePdf;
    if (action === 'submit') {
      const citations = Array.from(JSON.stringify(snapshot.doc).match(/\bAnnex [A-Z]+\b/g) || []);
      if (citations.some((x) => !snapshot.annexes.some((a) => 'Annex ' + a.label === x)))
        throw new Error('A cited annex is missing. Restore it or revise the citation before submitting.');
      if (snapshot.annexes.some((a) => !a.caption.trim()))
        throw new Error('Add a caption for each employee annex.');
      if (
        !snapshot.signer ||
        !snapshot.company.trim() ||
        !snapshot.date ||
        !snapshot.name.trim() ||
        !snapshot.position.trim() ||
        !snapshot.contact.trim()
      )
        throw new Error('Complete the letter header, HR contact and authorized signatory.');
      if (!form.decision || !form.effectiveDate)
        throw new Error('Select the recommended decision and enter the authorized effective date.');
      for (const [key, title] of [
        ['summary', 'opening case summary'],
        ['facts', 'established facts'],
        ['explanation', 'explanation or verified non-submission'],
        ['findings', 'findings'],
        ['evidence', 'evidence'],
        ['policy', 'policy'],
        ['reasons', 'management’s reasons'],
        ['circumstances', 'relevant circumstances'],
      ]) {
        if (!data[key]?.trim()) throw new Error('Complete ' + title + ' in the memo.');
      }
      const { createEmployeePdf } = await import('./pdf');
      data.employeePdf = await storeFile(caseId, 'copy', await createEmployeePdf(snapshot, form));
    }
    const out = await workflowRpc('save_nod_memo', {
      p_nte_id: caseId,
      p_action: action,
      p_expected: stamp,
      p_data: data,
    });
    if (action === 'submit') {
      setDirty(false);
      onSaved();
      return;
    }
    setStamp(out);
    setDirty(at !== revision.current);
    setInfo(
      at === revision.current
        ? 'Draft saved.'
        : 'Earlier edits saved. Save again to include your latest changes.',
    );
  };
  function addBlock(key: string, blocks: any[]) {
    if (editor.current) insertInPart(editor.current, key, blocks);
  }
  async function attach(blob: Blob, name: string) {
    if (blob.size > 25 * 1024 * 1024) throw new Error('Use an employee-copy file of 25 MB or smaller.');
    if (
      blob.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      /\.docx$/i.test(name)
    ) {
      const { wordAnnexPdf } = await import('./wordAnnex');
      blob = await wordAnnexPdf(blob);
    } else if (blob.type === 'image/webp') {
      const png = await imageData(await dataUrl(blob), 2400);
      blob = await (await fetch(png)).blob();
    }
    if (blob.type === 'application/pdf') {
      const { PDFDocument } = await import('pdf-lib');
      await PDFDocument.load(await blob.arrayBuffer());
    } else if (['image/png', 'image/jpeg'].includes(blob.type)) {
      const bitmap = await createImageBitmap(blob);
      bitmap.close();
    } else
      throw new Error(
        'Choose a PDF, Word document or image. For an access-restricted link, attach a downloaded copy.',
      );
    const path = await storeFile(
      caseId,
      'annex',
      blob.type === 'application/pdf' ? blob : new Blob([blob], { type: blob.type }),
    );
    changed();
    setMemo((current) => {
      if (!current) return current;
      let n = 0;
      while (current.annexes.some((a) => a.label === annexLabel(n))) n++;
      return {
        ...current,
        signature: undefined,
        annexes: [
          ...current.annexes,
          { id: crypto.randomUUID(), label: annexLabel(n), path, name, caption: name },
        ],
      };
    });
  }
  function headingInput(
    k: 'date' | 'name' | 'company' | 'position' | 'contact',
    label: string,
    type = 'text',
  ) {
    return (
      <input
        aria-label={label}
        type={type}
        className="memo-inline"
        value={m[k]}
        placeholder={label}
        onChange={(e) => patch({ [k]: e.target.value })}
      />
    );
  }
  function option(k: string, label: string, type = 'text') {
    return (
      <label>
        {label}
        <input type={type} value={form[k] || ''} onChange={(e) => change(k, e.target.value)} />
      </label>
    );
  }
  const decisionLine = [
    form.decision && outcomeLabel(form.decision),
    form.effectiveDate && 'effective ' + dateLabel(form.effectiveDate),
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="nod-workbench">
      <section className="memo-case">
        <div className="memo-case-title">
          <div>
            <small>Case Summary</small>
            <h3>{c.name}</h3>
            <span>{[c.position, m.company || c.unit].filter(Boolean).join(' · ')}</span>
          </div>
          <span>{identifiers(c)}</span>
        </div>
        <p>{caseSummary(c)}</p>
        <dl>
          {[
            ['NTE issued', phTime(c.issued)],
            ['Service / acknowledgment', phTime(c.service)],
            ['Employee response', c.responded ? phTime(c.responded) : receiptStatus(c)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {missing.length > 0 && <p className="memo-private">HR verification · {missing.join(', ')}</p>}
        {!!c.reviewNotes?.length && (
          <details>
            <summary>Private approval comments</summary>
            {c.reviewNotes.map((n, i) => (
              <p key={i}>
                {phTime(n.at)} · {n.text}
              </p>
            ))}
          </details>
        )}
        <div className="memo-actions">
          <button onClick={() => addBlock('summary', [plain(caseSummary(c))])}>Insert Case Summary</button>
          {['Original NTE', 'Full explanation', 'Supporting evidence'].map((t) => (
            <button key={t} aria-expanded={tab === t} onClick={() => setTab(tab === t ? '' : t)}>
              {t}
            </button>
          ))}
        </div>
      </section>
      <div className={'memo-layout ' + (tab ? 'with-source' : '')}>
        {tab && (
          <aside className="memo-source">
            <div className="memo-case-title">
              <strong>{tab}</strong>
              <button onClick={() => setTab('')} aria-label="Close case record">
                ×
              </button>
            </div>
            {tab === 'Original NTE' &&
              (c.body ? (
                <iframe
                  sandbox=""
                  title="Original NTE"
                  srcDoc={
                    '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; img-src data: https:; style-src &apos;unsafe-inline&apos;; form-action &apos;none&apos;">' +
                    c.body
                  }
                />
              ) : (
                <p>Original NTE document unavailable.</p>
              ))}
            {tab === 'Full explanation' && (
              <>
                <p className="memo-full-response">{c.response || c.nonSubmission || receiptStatus(c)}</p>
                {c.response && (
                  <>
                    <label>
                      Exact passage from the explanation
                      <textarea rows={3} value={quote} onChange={(e) => setQuote(e.target.value)} />
                    </label>
                    <button
                      disabled={!quote.trim() || !c.response.includes(quote)}
                      onClick={() => {
                        addBlock('explanation', [
                          {
                            type: 'paragraph',
                            content: [{ type: 'text', marks: [{ type: 'italic' }], text: quote }],
                          },
                        ]);
                        setQuote('');
                      }}
                    >
                      Insert quotation in italics
                    </button>
                  </>
                )}
              </>
            )}
            {tab === 'Supporting evidence' && (
              <>
                {fileError && <p role="alert">{fileError}</p>}
                {!files.length && !fileError && <p>No attached case evidence recorded.</p>}
                {files.map((f, i) => (
                  <div className="memo-file" key={i}>
                    <strong>{f.name}</strong>
                    <div>
                      <button
                        onClick={() =>
                          run(async () => {
                            try {
                              const blob = await f.load();
                              if (
                                !['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(
                                  blob.type,
                                )
                              )
                                throw new Error('Open the original file to review this format.');
                              setFilePreview(URL.createObjectURL(blob));
                            } catch (e) {
                              if (!f.open) throw e;
                              setFileError(
                                'This source requires its original viewer. Use the source link below.',
                              );
                            }
                          })
                        }
                      >
                        View alongside memo
                      </button>
                      {f.open && <button onClick={f.open}>Open original</button>}
                      <button
                        disabled={busy}
                        onClick={() => run(async () => attach(await f.load(), f.name))}
                      >
                        Include as annex
                      </button>
                    </div>
                  </div>
                ))}
                {filePreview && <iframe sandbox="" title="Evidence file" src={filePreview} />}
              </>
            )}
          </aside>
        )}
        <div className="memo-compose">
          <FormatBar editorRef={editor} />
          <article className="memo-paper">
            <div className="memo-letterhead">
              {m.logo ? <img alt="Company letterhead" src={m.logo} /> : <strong>{m.company}</strong>}
            </div>
            <div className="memo-header">
              {[
                ['Date', headingInput('date', 'Memo date', 'date')],
                [
                  'To',
                  <>
                    {headingInput('name', 'Employee name')}
                    <div>
                      {headingInput('company', 'Employing company')}
                      {headingInput('position', 'Position')}
                    </div>
                  </>,
                ],
                [
                  'From',
                  <>
                    <select
                      aria-label="Authorized signatory"
                      value={m.signer?.id || ''}
                      onChange={(e) =>
                        patch({ signer: c.signers.find((s) => s.id === e.target.value) || null })
                      }
                    >
                      <option value="">Select authorized signatory</option>
                      {c.signers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <span>{m.signer?.title}</span>
                  </>,
                ],
                [
                  'CC',
                  <>
                    <span>{m.cc.map((p) => p.name).join(', ')}</span>
                    <select
                      aria-label="Add CC recipient"
                      value=""
                      onChange={(e) => {
                        const p = people.find((x) => x.id === e.target.value);
                        if (p) patch({ cc: [...m.cc, p] });
                      }}
                    >
                      <option value="">Add recipient</option>
                      {people
                        .filter((p) => !m.cc.some((x) => x.id === p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    {m.cc.map((p) => (
                      <button
                        key={p.id}
                        className="memo-remove"
                        onClick={() => patch({ cc: m.cc.filter((x) => x.id !== p.id) })}
                        aria-label={'Remove ' + p.name}
                      >
                        × {p.name}
                      </button>
                    ))}
                  </>,
                ],
                ['Re', <strong>NOTICE OF DECISION</strong>],
              ].map(([k, v]) => (
                <React.Fragment key={String(k)}>
                  <span>{k}</span>
                  <span>:</span>
                  <div>{v}</div>
                </React.Fragment>
              ))}
            </div>
            <hr />
            <div
              style={
                {
                  '--memo-outcome': JSON.stringify(
                    [decisionLine, decisionText(form)].filter(Boolean).join(' · '),
                  ),
                } as React.CSSProperties
              }
            >
              <RichLetter value={m.doc} editorRef={editor} onUpdate={(doc) => patch({ doc })} />
            </div>
            <div className="memo-signoff">
              <label>For questions, please contact {headingInput('contact', 'HR contact')}.</label>
              {m.signature && (
                <img className="memo-signature" alt="Authorized signatory signature" src={m.signature} />
              )}
              <strong>{m.signer?.name}</strong>
              <span>{m.signer?.title}</span>
            </div>
          </article>
        </div>
      </div>
      <div className="memo-settings">
        <h3>Decision details</h3>
        <div className="memo-grid">
          <label>
            Recommended decision
            <select value={form.decision || ''} onChange={(e) => change('decision', e.target.value)}>
              <option value="">Select after review</option>
              {outcomes.map((o) => (
                <option key={o} value={o}>
                  {outcomeLabel(o)}
                </option>
              ))}
            </select>
          </label>
          {option('effectiveDate', 'Authorized effective date', 'date')}
          {form.decision === 'Suspension' && (
            <>
              {option('days', 'Suspension days', 'number')}
              <label>
                Schedule
                <select
                  value={form.scheduleStatus || 'TBA'}
                  onChange={(e) => change('scheduleStatus', e.target.value)}
                >
                  <option>TBA</option>
                  <option>Scheduled</option>
                </select>
              </label>
              {form.scheduleStatus === 'Scheduled' && (
                <label>
                  Dates (YYYY-MM-DD, comma-separated)
                  <input
                    value={(form.dates || []).join(',')}
                    onChange={(e) =>
                      change(
                        'dates',
                        e.target.value.split(',').map((x) => x.trim()),
                      )
                    }
                  />
                </label>
              )}
            </>
          )}
          {form.decision === 'Salary Deduction' && (
            <>
              {option('legalBasis', 'Legal or contractual basis')}
              {option('total', 'Total PHP', 'number')}
              {option('perCutoff', 'PHP per cutoff', 'number')}
              {option('installments', 'Installments', 'number')}
              {option('firstDate', 'First deduction date', 'date')}
              {option('finalDate', 'Final deduction date', 'date')}
            </>
          )}
        </div>
        {m.signer && m.signer.id === c.actorId && (
          <details>
            <summary>Sign this memo as {m.signer.name}</summary>
            <SignaturePad ref={signature} />
            <button
              onClick={() => {
                const value = signature.current?.getSignatureDataUrl();
                if (value) patch({ signature: value });
              }}
            >
              Apply my signature
            </button>
          </details>
        )}
        <details>
          <summary>Letterhead and prior finalized decisions</summary>
          <label>
            Company letterhead image
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) run(async () => patch({ logo: await imageData(await dataUrl(f)) }));
              }}
            />
          </label>
          {!!m.logo && <button onClick={() => patch({ logo: '' })}>Use company name as letterhead</button>}
          <label>
            Prior finalized decision
            <select value={prior} onChange={(e) => setPrior(e.target.value)}>
              <option value="">Select a recorded decision</option>
              {c.prior.map((p) => (
                <option key={p.id} value={p.id}>
                  {priorLabel(p)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Relevance to this case
            <input value={relevance} onChange={(e) => setRelevance(e.target.value)} />
          </label>
          <button
            disabled={!prior || !relevance.trim()}
            onClick={() => {
              const p = c.prior.find((x) => x.id === prior);
              if (p) {
                addBlock('circumstances', [plain(priorLabel(p) + '. ' + relevance.trim())]);
                patch({ priorId: p.id });
                setPrior('');
                setRelevance('');
              }
            }}
          >
            Insert prior decision and relevance
          </button>
        </details>
        <h3>Employee annexes</h3>
        <div className="memo-actions">
          <button onClick={() => setTab('Supporting evidence')}>Select case evidence</button>
          <label className="memo-filepick">
            Attach PDF, Word or image
            <input
              type="file"
              accept=".pdf,.docx,image/png,image/jpeg,image/webp"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) run(() => attach(f, f.name));
              }}
            />
          </label>
        </div>
        {m.annexes.map((a) => (
          <div className="memo-annex" key={a.id}>
            <b>Annex {a.label}</b>
            <label>
              Caption
              <input
                value={a.caption}
                onChange={(e) =>
                  patch({
                    annexes: m.annexes.map((x) => (x.id === a.id ? { ...x, caption: e.target.value } : x)),
                  })
                }
              />
            </label>
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const ed = editor.current;
                if (ed) {
                  ed.chain()
                    .focus()
                    .insertContent({
                      type: 'text',
                      text:
                        (ed.state.selection.$from.parent
                          .textBetween(0, ed.state.selection.$from.parentOffset)
                          .match(/\S$/)
                          ? ' '
                          : '') +
                        'Annex ' +
                        a.label,
                      marks: [{ type: 'bold' }],
                    })
                    .run();
                }
              }}
            >
              Cite at cursor
            </button>
            <button onClick={() => patch({ annexes: m.annexes.filter((x) => x.id !== a.id) })}>
              Remove
            </button>
          </div>
        ))}
      </div>
      <p className="memo-route">
        Approval route · {(decision.approver_steps || []).map((s: any) => s.userName).join(' → ')}
      </p>
      {error && (
        <p role="alert" className="memo-error">
          {error}
        </p>
      )}
      {info && <p role="status">{info}</p>}
      <div className="memo-footer">
        <span>{dirty ? 'Unsaved changes' : 'Draft'}</span>
        <div className="memo-actions">
          <button disabled={busy} onClick={() => run(() => save('save'))}>
            Save Draft
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { createEmployeePdf } = await import('./pdf');
                setPreview(
                  await createEmployeePdf({ ...m, doc: editor.current?.getJSON() || m.doc }, form),
                );
              })
            }
          >
            Preview Employee Copy
          </button>
          <button className="memo-primary" disabled={busy} onClick={() => run(() => save('submit'))}>
            Submit for Approval
          </button>
        </div>
      </div>
      {preview && (
        <MemoPreview
          file={preview}
          name={'Notice-of-Decision-' + (c.number || 'draft')}
          onClose={() => setPreview(undefined)}
        />
      )}
    </div>
  );
}
