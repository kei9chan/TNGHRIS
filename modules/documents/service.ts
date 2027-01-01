import { supabase } from '../../services/supabaseClient';

export type Label = { id: string; name: string };
export type Person = Label & {
  number: string;
  employer: string;
  rev: number;
  state: string;
  unique_number: boolean;
};
export type Copy = Omit<Person, 'unique_number'> & { person: string; pdf: boolean; status: string };
export type Mode = 'agreement' | 'receipt' | 'view';
export type Policy = { id: string; label: string; mode: Mode };
export type Verification = { mode: Mode; otp_required: boolean };
export const requirement = ({ mode, otp_required }: Verification) =>
  mode === 'view'
    ? 'View and download only'
    : mode === 'agreement'
      ? 'Agreement · Email OTP required'
      : otp_required
        ? 'Receipt only · Email OTP required'
        : 'One-click receipt · No OTP';
export type Batch = Verification & {
  document_type: string;
  category: string;
  id: string;
  title: string;
  entity: string;
  owner_id: string;
  employer: string;
  reviewer_name: string;
  archived: boolean;
};
export type Template = { id: string; title: string; entity: string; body: string };
export type Home = {
  viewer: string;
  policies: Policy[];
  companies: Label[];
  reviewers: Label[];
  templates: Template[];
  batches: Batch[];
};
export type Detail = { protectedContract?: boolean; batch: string; archived: boolean; people: Person[]; copies: Copy[] };
export type ContractTerms = {
  position: string; basic: string; effective: string; basis: string; annexes: string;
};
export type Preview = {
  protectedContract?: boolean;
  snapshot?: ContractTerms & { fingerprint: string; recorded: string };
  versions?: { type: string; date: string; signed: string; hash: string }[];
  item: Copy; token: string | null; body: string | null; pdf: string | null };
export type Action =
  'list' | 'detail' | 'preview' | 'create' | 'add' | 'retire' | 'review' | 'template' | 'archive';
export class AccessError extends Error {}
export async function call<T>(action: Action, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc('document_center', { action, args });
  if (error) {
    if (error.code === '42501')
      throw new AccessError('Access restricted to authorized document preparers and reviewers.');
    throw new Error(
      error.code === 'P0001'
        ? error.message
        : 'Unable to verify the workspace. Refresh and check saved drafts before retrying.',
    );
  }
  return data as T;
}
export function eligible(p: Person) {
  return p.unique_number && ['Payroll match', 'Confirmed', 'Review'].includes(p.state);
}
export function matchFiles(files: File[], people: Person[]) {
  const seen = new Set<string>();
  return files.map((file) => {
    const key = file.name
      .replace(/\.pdf$/i, '')
      .trim()
      .toLowerCase();
    const options = people.filter((p) => eligible(p) && p.number.trim().toLowerCase() === key);
    const person = options.length === 1 && !seen.has(key) ? options[0] : undefined;
    seen.add(key);
    return { file, person };
  });
}
export async function verifyPdf(bytes: Uint8Array) {
  if (bytes.length > 5242880 || !bytes.length) throw Error('Choose a PDF up to 5 MB.');
  const { PDFDocument, PDFDict, PDFName, PDFStream } = await import('pdf-lib');
  try {
    const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
    if (!document.getPageCount()) throw Error();
    for (const [, obj] of document.context.enumerateIndirectObjects()) {
      const dict = obj instanceof PDFStream ? obj.dict : obj;
      if (
        dict instanceof PDFDict &&
        [
          'AA',
          'OpenAction',
          'JS',
          'JavaScript',
          'EmbeddedFiles',
          'AcroForm',
          'Launch',
          'RichMediaContent',
        ].some((k) => dict.has(PDFName.of(k)))
      )
        throw Error();
    }
    return document.getPageCount();
  } catch {
    throw Error('Choose a readable, flattened PDF without passwords, forms or active content.');
  }
}
export async function encodePdf(file: File) {
  if (!/\.pdf$/i.test(file.name) || file.size > 5242880) throw Error('Choose a PDF up to 5 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  await verifyPdf(bytes);
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}
