import { supabase } from '../../../services/supabaseClient';
import { fetchNTEIncidentContext, resolveIncidentEvidence } from '../../../services/incidentReportService';
import type { CaseFile, CaseContext } from './model';
const bucket = () => supabase.storage.from('nod-memos');
export async function storedFile(path: string) {
  const { data, error } = await bucket().download(path);
  if (error || !data) throw new Error(error?.message || 'The file could not be opened.');
  return data;
}
export async function storeFile(caseId: string, kind: 'annex' | 'copy', file: Blob) {
  const ext: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
  if (!ext[file.type]) throw new Error('Choose a PDF, JPEG or PNG copy for the employee annex.');
  const path = caseId + '/' + kind + '/' + crypto.randomUUID() + '.' + ext[file.type];
  const { error } = await bucket().upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}
export function validUrl(s: string) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}
export async function remoteFile(s: string) {
  const url = validUrl(s);
  if (!url) throw new Error('This file needs a downloadable HTTPS link.');
  const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error('Open the evidence and attach a PDF or image copy.');
  return r.blob();
}
export async function caseFiles(caseId: string, c: CaseContext, extra: string[]) {
  const report = await fetchNTEIncidentContext(caseId);
  const source = await resolveIncidentEvidence(report);
  const files: CaseFile[] = [];
  const links = new Set<string>();
  function add(name: string, url?: string) {
    if (!url || !validUrl(url) || links.has(url)) return;
    links.add(url);
    files.push({
      name,
      load: () => remoteFile(url),
      open: () => window.open(validUrl(url), '_blank', 'noopener,noreferrer'),
    });
  }
  source.forEach((x) => add(x.name, x.url));
  extra.forEach((s, i) => add(i ? 'Explanation evidence' : 'NTE supporting evidence', s));
  if (c.responseFile)
    files.push({
      name: 'Employee response attachment',
      load: async () => {
        const { data, error } = await supabase.storage
          .from('nte-response-attachments')
          .download(c.responseFile);
        if (error) throw error;
        return data;
      },
    });
  return files;
}
export const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('File could not be read.'));
    reader.readAsDataURL(blob);
  });
export async function imageData(src: string, max = 700) {
  let url = src;
  if (!/^data:image\/(png|jpeg|webp);base64,/i.test(src)) url = await dataUrl(await remoteFile(src));
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
