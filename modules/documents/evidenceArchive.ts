export type Report = {
  valid: boolean;
  exitAccess: boolean;
  snapshot: string;
  events: { digest: string; payload: string; actor: string | null }[];
};
export type Part = { copy: string; key: 'signed' | 'original' | 'scan'; attempt?: string };
const enc = new TextEncoder();
async function hash(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export async function evidenceArchive(
  copy: string,
  report: Report,
  getFile: (part: Part) => Promise<string>,
) {
  const { default: Zip } = await import('jszip');
  const zip = new Zip(),
    manifest: string[] = [];
  const data = JSON.parse(report.snapshot);
  if (!report.valid || copy !== data.copy.id || !report.events.length) throw Error('Invalid history');
  let previous = 'origin',
    last = '',
    sequence = 0;
  const rows: string[] = [];
  for (const entry of report.events) {
    const meta = JSON.parse(entry.payload);
    if (
      meta.copy !== copy ||
      meta.previous !== previous ||
      meta.seq !== ++sequence ||
      entry.digest !== (await hash(enc.encode(entry.payload)))
    )
      throw Error('Invalid sequence');
    previous = entry.digest;
    last = meta.state;
    rows.push(meta.at + '    ' + meta.event + '    ' + (entry.actor || meta.actor || 'System'));
  }
  if (last !== (await hash(enc.encode(report.snapshot)))) throw Error('Invalid snapshot');
  async function add(file: string, bytes: Uint8Array<ArrayBuffer>, expected?: string) {
    const digest = await hash(bytes);
    if (expected !== undefined && expected !== digest) throw Error('File mismatch');
    zip.file(file, bytes);
    manifest.push(digest + '  ' + file);
  }
  async function source(name: string, part: Part, expected: string) {
    const body = await getFile(part);
    await add(
      name,
      Uint8Array.from(atob(body), (c) => c.charCodeAt(0)),
      expected,
    );
  }
  await source('original.' + data.copy.format, { copy, key: 'original' }, data.copy.source_sha256);
  for (const s of data.service)
    if (s.scan_sha256)
      await source('service-' + s.seq + '.pdf', { copy, key: 'scan', attempt: s.id }, s.scan_sha256);
  for (const r of data.requests)
    if (r.final_sha256)
      await source(
        r.otp_required === false ? 'receipt.pdf' : 'signed.pdf',
        { copy, key: 'signed' },
        r.final_sha256,
      );
  await add('record.json', enc.encode(report.snapshot));
  await add('history.json', enc.encode(JSON.stringify(report.events, null, 2)));
  const summary = [
    'CONFIDENTIAL    /    HR DOCUMENT EVIDENCE',
    '',
    data.batch.title,
    data.copy.employer_name,
    data.copy.employee_name + '    ' + data.copy.employee_no,
    'Copy ' + copy,
    '',
    'Service history',
    ...data.service.map((s: any) =>
      [
        s.outcome,
        s.occurred,
        s.place,
        'Served by ' + s.representative,
        'Witnesses ' + [s.witness1, s.witness2].filter(Boolean).join(', '),
        s.notes,
      ]
        .filter(Boolean)
        .join('    '),
    ),
    '',
    'Timeline (UTC)',
    ...rows,
    '',
    'Latest event SHA-256',
    previous,
    '',
    'Compare the latest digest with the corresponding event in HRIS. Check file contents against SHA256SUMS.txt.',
    'Each digest covers the exact UTF-8 payload string. Each payload contains the previous digest and the last state covers record.json.',
    'The actor ID is recorded in each payload. Display names are current at export.',
    'A download request or accepted Telegram message does not prove a person read or agreed to the document.',
    'This private archive may include internal notes and witnesses. Keep it with authorized HR staff.',
  ];
  await add('Read-me.txt', enc.encode(summary.join('\n')));
  zip.file('SHA256SUMS.txt', manifest.join('\n') + '\n');
  return zip.generateAsync({ type: 'uint8array' });
}
