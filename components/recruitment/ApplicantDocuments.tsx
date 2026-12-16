import React, { useState } from 'react';
import type { Application } from '../../types';
import { applicantDocumentLinks, signedResumeUrl, type ApplicantDocumentLink } from '../../services/applicantDocuments';
import { supabase } from '../../services/supabaseClient';

const linkStyle = 'inline-flex min-h-11 items-center rounded-lg border border-indigo-200 px-3 text-sm font-semibold text-indigo-700 underline dark:border-indigo-700 dark:text-indigo-300';
const projectUrl = import.meta.env.VITE_SUPABASE_URL;

function ResumeButton({ doc }: { doc: Extract<ApplicantDocumentLink, { kind: 'resume' }> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function open() {
    if (busy) return;
    // Open in the click gesture so mobile browsers do not block an async popup.
    const preview = window.open('about:blank', '_blank');
    if (!preview) {
      setMessage('Allow new tabs for HRIS, then try again.');
      return;
    }
    preview.opener = null;
    setBusy(true);
    setMessage('');
    try {
      const freshUrl = await signedResumeUrl(supabase, doc, projectUrl);
      if (!preview.closed) preview.location.replace(freshUrl);
    } catch {
      preview.close();
      setMessage('Résumé unavailable. Retry or ask HR to check your access.');
    } finally {
      setBusy(false);
    }
  }
  return <>
    <button type="button" className={linkStyle} onClick={open} disabled={busy}>
      {busy ? 'Opening…' : message ? 'Retry opening resume' : 'Open uploaded resume'}
    </button>
    {message && <p role="alert" className="mt-1 text-sm text-rose-600 dark:text-rose-300">{message}</p>}
  </>;
}

export default function ApplicantDocuments({ applications, portfolio, linkedin }: { applications: Application[]; portfolio?: string; linkedin?: string }) {
  const documents = applicantDocumentLinks(applications, portfolio, linkedin, projectUrl);
  return <section>
    <h3 className="mb-2 border-b pb-2 text-lg font-medium text-slate-900 dark:text-white">Resumes and portfolio</h3>
    {documents.length ? <ul className="flex flex-wrap gap-3">{documents.map(doc =>
      <li key={doc.kind === 'resume' ? doc.applicationId : doc.url}>
        {doc.kind === 'resume' ? <ResumeButton doc={doc}/> :
          <a className={linkStyle} href={doc.url} target="_blank" rel="noopener noreferrer">Open {doc.label.toLowerCase()}</a>}
      </li>)}</ul> : <p className="text-sm text-slate-500 dark:text-slate-400">No resume or portfolio link was recorded.</p>}
  </section>;
}
