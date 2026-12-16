import { CANDIDATE_DOCUMENT_MIME_BY_EXTENSION as types } from './offerApprovalDocuments';

// Update in lockstep with the submission RPC when the reviewed notice changes.
export const noticeVersion = 'recruitment-2026-12-17-v2';

const hiringCompanies: Record<string, string> = {
  'inflatable-island': 'Beachbosses, Inc.',
  'dessert-museum': 'Athousandconcepts Inc.',
  'fun-roof': 'The Fun Guys Corp.',
  'gootopia': 'Slimeology Inc.',
  'bakebe-smaison': 'BakebePH Inc.',
  'bakebe-smaura': 'BakebePH Inc.',
};

export function recruitmentController(slug: string) {
  const key = slug.toLowerCase();
  if (Object.hasOwn(hiringCompanies, key)) return hiringCompanies[key] + ' is responsible for your application.';
  return 'Only the company hiring for your role handles your application. It may be Beachbosses, Inc., Athousandconcepts Inc., The Fun Guys Corp., Slimeology Inc. or BakebePH Inc.';
}

export function externalCareerLink(input: string) {
  if (!/^https?:\/\/[^/?#\s@\\]+(?:[/?#]|$)/i.test(input) ||
      /[\s\\\x00-\x1f\x7f]|recruitment-uploads|\/storage\/v1\//i.test(input)) return false;
  try {
    const url = new URL(input);
    return Boolean(url.hostname) && !url.username && !url.password &&
      !/\.supabase\.(co|in)$/i.test(url.hostname);
  } catch { return false; }
}

// Only a one-way digest is sent to Storage. The random proof stays in the form
// until the submit RPC. Knowing a file path or an APP reference is insufficient.
export async function privateResume(file: File, token: string, slug: string, job: string | null, proof: string) {
  const mime = file.type.toLowerCase();
  const suffix = file.name.split('.').pop()?.toLowerCase() || '';
  const ext = Object.hasOwn(types, suffix) && (!mime || types[suffix] === mime)
    ? suffix : Object.keys(types).find(key => types[key] === mime);
  if (!ext || !file.size) throw new Error('Invalid file');
  const value = ['resume-v2', token, job || '', proof, ext, slug].join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  // Supabase uses multipart uploads. Strip the supplied filename there too.
  const body = new File([file], 'resume.' + ext, {type: types[ext]});
  return {path: 'resumes/intake/' + key + '.' + ext, body, proof, ext};
}
