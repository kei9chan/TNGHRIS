import {atcLegalName,businessUnitName} from '../../../utils/businessUnitName.ts';
import type { JSONContent } from '@tiptap/core';
import { formatIRDisplayId, formatNTEDisplayId } from '../../../utils/formatCaseId';

export type Person = { id: string; name: string; title: string };
export type Prior = { id: string; ref: string; date: string; outcome: string };
export type CaseFile = { name: string; load: () => Promise<Blob>; open?: () => void };
export interface CaseContext {
  name: string;
  position: string;
  unit: string;
  number: string;
  irNumber: number;
  category: string;
  details: string;
  body: string;
  issued: string;
  service: string;
  method: string;
  responded: string;
  response: string;
  deadline: string;
  nonSubmission: string;
  actorId?: string;
  responseFile: string;
  logo: string;
  reviewNotes?: { at: string; text: string }[];
  signers: Person[];
  prior: Prior[];
}
export interface Annex {
  id: string;
  label: string;
  path: string;
  caption: string;
  name: string;
}
export interface Memo {
  caseId: string;
  version: 1;
  name: string;
  company: string;
  position: string;
  date: string;
  logo: string;
  signer: Person | null;
  signature?: string;
  cc: Person[];
  contact: string;
  priorId: string;
  doc: JSONContent;
  annexes: Annex[];
}
export const parts = [
  ['summary', 'Case Summary', 'Opening paragraph'],
  ['explanation', 'Employee’s Explanation', 'Material points, disputed facts and relevant context'],
  ['facts', 'Evidence and Findings', 'Established facts'],
  ['evidence', '', 'Evidence considered'],
  ['findings', '', 'Findings and reasoning for each allegation'],
  ['policy', 'Policy and Management’s Reasons', 'Applicable provision and how it applies'],
  ['circumstances', '', 'Mitigating or aggravating circumstances'],
  ['reasons', '', 'Management’s reasons'],
  ['nextSteps', 'Decision and Next Steps', 'Instructions applicable to the selected decision'],
] as const;
export const outcomes = [
  'CaseDismissed',
  'Verbal Warning',
  'Written Warning',
  'Suspension',
  'Salary Deduction',
  'Termination',
];
export const outcomeLabel = (value: string) =>
  value === 'CaseDismissed' ? 'Close without violation' : value;
export const dateLabel = (s: string) =>
  s && Number.isFinite(Date.parse(s))
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Manila',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date(s))
    : '';
export const plain = (s: string): JSONContent => ({
  type: 'paragraph',
  ...(s ? { content: [{ type: 'text', text: s }] } : {}),
});
export const textOf = (n: JSONContent): string =>
  n.text ??
  (n.type === 'hardBreak'
    ? '\n'
    : (n.content || []).map(textOf).join(['paragraph', 'heading'].includes(n.type || '') ? '' : '\n'));
export function annexLabel(i: number): string {
  return (i >= 26 ? annexLabel(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
}
export function allegations(c: CaseContext) {
  const lines = (c.details || '').split(/\r?\n/);
  return [
    ...new Set(
      lines.map((x) => x.trim().match(/^\d+[.)]\s+(.{3,180})$/)?.[1]).filter((x): x is string => !!x),
    ),
  ];
}
export function caseSummary(c: CaseContext) {
  const topics = allegations(c);
  const recorded = topics.length
    ? topics.join('; ')
    : (c.details || '').split(/\n/)[0]?.trim().slice(0, 300);
  const content = /\[(?:insert|verify|date|employee|name|specify)[^\]]*\]/i.test(recorded) ? '' : recorded;
  return (
    'In ' +
    (formatNTEDisplayId(c.number) || 'the Notice to Explain') +
    (c.issued ? ' issued on ' + dateLabel(c.issued) : '') +
    ', you were asked to respond to ' +
    (content
      ? 'the following reported concerns: ' + content.replace(/[.;:]$/, '')
      : 'the allegation concerning ' + (c.category || 'the reported incident')) +
    '.'
  );
}
export function receiptStatus(c: CaseContext) {
  if (c.response?.trim() || c.responded) return 'Explanation recorded';
  if (c.nonSubmission) return 'Verified non-submission';
  if (!c.service) return 'Awaiting documented service';
  if (c.deadline && Date.now() >= Date.parse(c.deadline))
    return 'Deadline passed · verify submission record';
  return 'Response pending';
}
const legalEmployers: Record<string, string> = {
  'Inflatable Island Beach Club': 'Beachbosses, Inc.',
  'The Dessert Museum': atcLegalName,
  [atcLegalName]: atcLegalName,
  'The Fun Roof': 'The Fun Guys Corp.',
  'Gootopia - SM MOA': 'Slimeology Inc.',
  'Gootopia SM North Edsa': 'Slimeology Inc.',
  'Bakebe - S Maison': 'BakebePH Inc.',
  'Bakebe - SM Aura': 'BakebePH Inc.',
};
export function createMemo(c: CaseContext, id: string, fields: Record<string, any>): Memo {
  if (fields.memo?.version === 1 && fields.memo.caseId === id) return structuredClone(fields.memo);
  const content = parts.map(([key]) => {
    let blocks = String(fields[key] || '')
      .split(/\r?\n/)
      .map(plain);
    if (key === 'explanation' && !fields[key] && c.nonSubmission) blocks = [plain(c.nonSubmission)];
    if (key === 'findings' && !fields[key]) {
      const labels = allegations(c);
      blocks = (labels.length ? labels : ['Allegation']).flatMap((label, i) => [
        { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: i + 1 + '. ' + label }] },
        plain(''),
      ]);
    }
    return { type: 'section_' + key, content: blocks };
  });
  const image = new DOMParser()
    .parseFromString(c.body || '', 'text/html')
    .querySelector('img[alt="Company Logo" i]');
  return {
    version: 1,
    caseId: id,
    name: c.name || '',
    position: c.position || '',
    company: legalEmployers[businessUnitName(c.unit)] || '',
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date()),
    logo: image?.getAttribute('src') || c.logo || '',
    signer: null,
    cc: [],
    contact: 'Human Resources Department',
    priorId: '',
    doc: { type: 'doc', content },
    annexes: [],
  };
}
export function priorLabel(p: Prior) {
  return [p.ref, dateLabel(p.date), outcomeLabel(p.outcome)].filter(Boolean).join(' · ');
}
export function workflowFields(m: Memo, form: Record<string, any>) {
  const keys = ['decision', 'effectiveDate'];
  if (form.decision === 'Suspension') keys.push('days', 'scheduleStatus', 'dates');
  if (form.decision === 'Salary Deduction')
    keys.push('legalBasis', 'total', 'perCutoff', 'installments', 'firstDate', 'finalDate');
  const values: Record<string, any> = { memo: m, scheduleStatus: 'TBA' };
  for (const k of keys) if (form[k] !== undefined) values[k] = form[k];
  for (const node of m.doc.content || []) {
    const key = node.type?.replace('section_', '') || '';
    if (parts.some(([name]) => name === key)) {
      values[key] = (node.content || [])
        .filter((n) => key !== 'findings' || n.type !== 'heading')
        .map(textOf)
        .join('\n')
        .trim();
    }
  }
  return values;
}
export function decisionText(f: Record<string, any>) {
  if (!f.decision) return '';
  if (f.decision === 'Suspension')
    return [
      f.days && f.days + ' day(s)',
      f.scheduleStatus === 'Scheduled' ? (f.dates || []).join(', ') : 'Schedule to be confirmed',
    ]
      .filter(Boolean)
      .join(' · ');
  if (f.decision === 'Salary Deduction')
    return [
      f.total && 'Total PHP ' + f.total,
      f.perCutoff && 'PHP ' + f.perCutoff + ' per payroll cutoff',
      f.installments && f.installments + ' installments',
      f.firstDate && 'from ' + dateLabel(f.firstDate),
      f.finalDate && 'through ' + dateLabel(f.finalDate),
      f.legalBasis,
    ]
      .filter(Boolean)
      .join(' · ');
  return '';
}
export const identifiers = (c: CaseContext) =>
  [formatIRDisplayId(c.irNumber), formatNTEDisplayId(c.number)].filter(Boolean).join(' / ');
