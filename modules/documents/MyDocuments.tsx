import React, { useState, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { verifyPdf } from './service';
import { signing, type Summary, SignatureView } from './Signing';
import { supabase } from '../../services/supabaseClient';
type Item = { id: string; title: string; employer: string; released: string; opened?: string };
type Content = Item & {
  sample?: boolean;
  pdf?: string;
  body?: string;
  statement: string;
  outcome: string;
  acknowledged?: string;
};
const button = 'rounded-xl px-4 py-3 font-semibold bg-teal-700 text-center text-white disabled:opacity-50';
async function read<T>(action: string, args: object = {}): Promise<T> {
  const { data, error } = await supabase.rpc('my_private_documents', { action, args });
  if (error) throw Error('This document is unavailable for this account. Contact HR if you need help.');
  return data as T;
}
export default function MyDocuments() {
  const { user } = useAuth();
  return user?.id ? <Inbox key={user.id + window.location.search} search={window.location.search} /> : null;
}
export function Inbox({ search }: { search: string }) {
  const [requests, setRequests] = useState<Summary[]>([]);
  const [items, setItems] = useState<Item[]>(),
    [doc, setDoc] = useState<Content>(),
    [error, setError] = useState(''),
    [url, setUrl] = useState(''),
    [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false);
  const params = new URLSearchParams(search),
    sample = params.get('sample'),
    copy = params.get('copy'),
    request = params.get('sign');
  useEffect(() => {
    let active = true,
      link = '';
    void (async () => {
      try {
        if (request) return;
        if (!sample && !copy) {
          const assignments = await signing<Summary[]>('inbox').catch(() => null);
          if (active && assignments) setRequests(assignments);
          if (active && !assignments) setError('Could not load signature requests. Please refresh.');
          const rows = await read<Item[]>('list');
          if (active) setItems(rows);
          return;
        }
        const data = sample
          ? await read<Content>('sample', { sample })
          : await read<Content>('open', { copy });
        if (!active) return;
        if (data.pdf) {
          const bytes = Uint8Array.from(atob(data.pdf), (c) => c.charCodeAt(0));
          await verifyPdf(bytes);
          if (!active) return;
          link = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          setUrl(link);
        }
        setDoc(data);
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    })();
    return () => {
      active = false;
      if (link) URL.revokeObjectURL(link);
    };
  }, [search]);
  if (request)
    return (
      <SignatureView key={request} request={request} exit={() => window.location.assign('/my-documents')} />
    );
  return (
    <main className="bg-white text-slate-900 max-w-3xl mx-auto rounded-2xl border p-5 sm:p-8 space-y-5 break-words">
      <h1 className="font-bold text-2xl">My Documents</h1>
      {error && <div role="alert">{error}</div>}
      {!doc && !items && !error && <p>Checking access…</p>}
      {requests.map((r) => (
        <a key={r.id} href={'/my-documents?sign=' + r.id} className="block rounded-xl border p-4 space-y-1">
          <b>{r.title}</b>
          <p>{r.employer}</p>
          <p className="text-teal-800 font-semibold">
            {r.mode === 'receipt' ? 'Receipt only' : 'Agreement'} ·{' '}
            {r.state === 'Signing'
              ? r.signed
                ? 'Waiting for countersignature'
                : 'Your signature requested'
              : r.state}
          </p>
        </a>
      ))}
      {items && !requests.length && !error && !items.length && <p>No documents have been released to you.</p>}
      {items?.map((d) => (
        <a className="block border p-4 rounded-xl" key={d.id} href={'/my-documents?copy=' + d.id}>
          <b>{d.title}</b>
          <p>
            {d.employer} / {d.opened ? 'Opened' : 'New'}
          </p>
        </a>
      ))}
      {doc && (
        <>
          {doc.sample && (
            <p className="bg-amber-100 p-3 rounded-xl text-amber-900 font-bold">
              TEST ONLY / No action required
            </p>
          )}
          <p className="text-xs font-bold text-slate-600">
            {doc.sample ? 'SAMPLE EMPLOYER' : 'FROM YOUR EMPLOYER'}
          </p>
          <b>{doc.employer}</b>
          {doc.sample ? (
            <section className="p-5 bg-teal-50 rounded-xl space-y-2">
              <h2 className="font-bold text-xl">Private document preview</h2>
              <p>
                This sample confirms that the HR Notices link opens in HRIS. No employee document was issued
                or acknowledged.
              </p>
            </section>
          ) : (
            <>
              <h2 className="text-2xl font-bold">{doc.title}</h2>
              <p>{new Date(doc.released).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} Manila</p>
              {doc.outcome === 'signed' && (
                <p className="rounded-xl bg-teal-50 p-4">
                  <b>Signed in person.</b> Your signature confirmed receipt only. No further action is needed.
                </p>
              )}
              {url && (
                <>
                  <iframe title="Your document" src={url} className="w-full border rounded-lg h-96" />
                  <a className={button + ' block'} href={url} download="My-document.pdf">
                    Download PDF
                  </a>
                </>
              )}
              {doc.body && (
                <>
                  <article className="border p-4 whitespace-pre-wrap">{doc.body}</article>
                  <button className={button} onClick={() => window.print()}>
                    Print or save as PDF
                  </button>
                </>
              )}
              {doc.acknowledged ? (
                <p>Receipt confirmed.</p>
              ) : (
                doc.outcome === 'unsigned' && (
                  <>
                    <label className="block">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setChecked(e.target.checked)}
                      />{' '}
                      {doc.statement}
                    </label>
                    <button
                      className={button}
                      disabled={!checked || busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const time = await read<string>('acknowledge', { copy, statement: doc.statement });
                          setDoc({ ...doc, acknowledged: time });
                          setError('');
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Confirm receipt only
                    </button>
                  </>
                )
              )}
              <a href="/my-documents" className="block text-teal-800 underline">
                All my documents
              </a>
            </>
          )}
        </>
      )}
    </main>
  );
}
