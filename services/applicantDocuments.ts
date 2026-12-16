import type { Application } from '../types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseSupabaseStorageUrl } from './offerApprovalDocuments';

export const recruitmentBucket = 'recruitment-uploads';
export const resumeLinkSeconds = 90;
type Resume = {
  kind: 'resume'; label: string; applicationId: string; candidateId: string; path: string;
};
export type ApplicantDocumentLink = Resume | { kind: 'external'; label: string; url: string };

function validPath(value: string) {
  return !/[\\\x00-\x1f\x7f]/.test(value) &&
    !value.split('/').some(segment => !segment || segment === '.' || segment === '..');
}

// Only the raw file field or the historical raw resume_url can bind a file.
// A portfolio, applicant-supplied URL or expired signed link cannot do so.
function boundPath(file?: string | null, legacy?: string | null) {
  const path = file || legacy;
  return path?.startsWith('resumes/') && validPath(path) ? path : null;
}

export function applicantDocumentLinks(
  applications: Application[], portfolio: string | undefined, linkedin: string | undefined,
  projectUrl: string,
): ApplicantDocumentLink[] {
  const links = new Map<string, ApplicantDocumentLink>();
  const origin = new URL(projectUrl).origin;
  function external(value: string | undefined, label: string) {
    if (!value) return;
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
      // Never render a direct project storage URL, even when copied to portfolio_url.
      // Other sites (including third-party file hosts) remain ordinary links.
      if (url.origin === origin && url.pathname.startsWith('/storage/')) return;
      if (!links.has(url.href)) links.set(url.href, { kind: 'external', label, url: url.href });
    } catch { /* Relative paths and malformed legacy fields are not external links. */ }
  }
  for (const app of applications) {
    const path = boundPath(app.resumeFilePath, app.resumeUrl);
    if (path && app.id && app.candidateId && !links.has(path)) {
      links.set(path, { kind: 'resume', label: 'Uploaded resume', path,
        applicationId: app.id, candidateId: app.candidateId });
    }
    external(app.resumeFileUrl, 'Uploaded resume');
    external(app.resumeLink, 'Resume link');
    external(app.resumeUrl, 'Resume');
  }
  external(portfolio, 'Portfolio / supporting link');
  external(linkedin, 'LinkedIn / portfolio');
  return [...links.values()];
}

// Re-read the association with the current session on each click. Storage RLS
// independently checks the exact object, application and unit at signing time.
export async function signedResumeUrl(client: SupabaseClient, doc: Resume, projectUrl: string) {
  const {data: row, error} = await client.from('job_applications')
    .select('resume_file_path,resume_url')
    .eq('id', doc.applicationId).eq('candidate_id', doc.candidateId).maybeSingle();
  const path = row && boundPath(row.resume_file_path, row.resume_url);
  if (error || !path || path !== doc.path) throw new Error('Résumé no longer available');
  const result = await client.storage.from(recruitmentBucket).createSignedUrl(path, resumeLinkSeconds);
  if (result.error || !result.data?.signedUrl) throw new Error('Résumé access unavailable');
  const target = new URL(result.data.signedUrl);
  const location = parseSupabaseStorageUrl(target.href);
  if (target.origin !== new URL(projectUrl).origin ||
      !target.pathname.startsWith('/storage/v1/object/sign/') ||
      location?.bucket !== recruitmentBucket || location.path !== path || !target.searchParams.has('token')) {
    throw new Error('Unexpected résumé destination');
  }
  return target.href;
}
