import type { JSONContent } from '@tiptap/core';
import { dateLabel, decisionText, outcomeLabel, parts, textOf, type Memo } from './model';
import { dataUrl, imageData, storedFile } from './files';
import normal from '@fontsource/crimson-text/files/crimson-text-latin-400-normal.woff?url';
import bold from '@fontsource/crimson-text/files/crimson-text-latin-700-normal.woff?url';
import italics from '@fontsource/crimson-text/files/crimson-text-latin-400-italic.woff?url';
import bolditalics from '@fontsource/crimson-text/files/crimson-text-latin-700-italic.woff?url';
import { annexLabel } from './model';
let fonts: Promise<Record<string, string>> | undefined;
async function loadFonts() {
  if (!fonts)
    fonts = Promise.all(
      Object.entries({ normal, bold, italics, bolditalics }).map(async ([k, url]) => {
        const r = await fetch(url);
        if (!r.ok) throw new Error('Memo font could not load.');
        return [k, (await dataUrl(await r.blob())).split(',')[1]];
      }),
    )
      .then(Object.fromEntries)
      .catch((e) => {
        fonts = undefined;
        throw e;
      });
  return fonts;
}
export async function renderPdf(definition: any): Promise<Uint8Array<ArrayBuffer>> {
  const [{ default: pdfMake }, fontData] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    loadFonts(),
  ]);
  const names = {
    Letter: { normal: 'normal', bold: 'bold', italics: 'italics', bolditalics: 'bolditalics' },
  };
  const stream = pdfMake.createPdf(definition, undefined, names, fontData).getStream();
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    stream.on('error', reject);
    stream.on('data', (chunk: Uint8Array) => chunks.push(chunk));
    stream.on('end', () => {
      const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let offset = 0;
      for (const c of chunks) {
        bytes.set(c, offset);
        offset += c.length;
      }
      resolve(bytes);
    });
    stream.end();
  });
}
function block(n: JSONContent): any {
  const children = n.content || [];
  if (n.type === 'text')
    return {
      text: n.text || '',
      bold: n.marks?.some((m) => m.type === 'bold'),
      italics: n.marks?.some((m) => m.type === 'italic'),
      decoration: n.marks?.some((m) => m.type === 'underline') ? 'underline' : undefined,
    };
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'bulletList' || n.type === 'orderedList')
    return {
      [n.type === 'bulletList' ? 'ul' : 'ol']: children.map(block),
      start: n.attrs?.start || 1,
      margin: [8, 2, 0, 5],
    };
  if (n.type === 'listItem' || n.type === 'blockquote')
    return { stack: children.map(block), margin: [n.type === 'blockquote' ? 16 : 0, 0, 0, 0] };
  return {
    text: children.map(block),
    bold: n.type === 'heading',
    fontSize: n.type === 'heading' ? 13 : 12,
    margin: [Math.min(6, Math.max(0, n.attrs?.indent || 0)) * 15, 2, 0, 5],
  };
}
export function inCitationOrder(m: Memo) {
  const text = textOf(m.doc);
  return m.annexes
    .map((a, i) => ({ a, label: a.label || annexLabel(i) }))
    .map((x) => ({ ...x, pos: text.search(new RegExp('\\bAnnex\\s+' + x.label + '\\b', 'i')) }))
    .sort((a, b) => (a.pos < 0 ? Infinity : a.pos) - (b.pos < 0 ? Infinity : b.pos));
}
export async function createEmployeePdf(
  m: Memo,
  f: Record<string, any>,
  read: (path: string) => Promise<Blob> = storedFile,
): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib');
  const header = [
    ['Date', dateLabel(m.date)],
    ['To', [m.name, [m.company, m.position].filter(Boolean).join(', ')].filter(Boolean).join('\n')],
    ['From', [m.signer?.name, m.signer?.title].filter(Boolean).join('\n')],
    ['CC', m.cc.map((p) => p.name).join(', ')],
    ['Re', 'NOTICE OF DECISION'],
  ];
  const content: any[] = [];
  if (m.logo)
    content.push({
      image: await imageData(m.logo),
      fit: [125, 68],
      alignment: 'center',
      margin: [0, 0, 0, 12],
    });
  else if (m.company)
    content.push({ text: m.company, bold: true, alignment: 'center', fontSize: 16, margin: [0, 0, 0, 12] });
  content.push(
    {
      layout: 'noBorders',
      table: {
        widths: [48, 9, '*'],
        body: header.map(([k, v]) => [k, ':', { text: v || '', bold: k === 'To' || k === 'Re' }]),
      },
    },
    { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 482, y2: 0, lineWidth: 1 }], margin: [0, 8, 0, 12] },
  );
  for (const s of m.doc.content || []) {
    const key = s.type?.replace('section_', '');
    const title = parts.find((x) => x[0] === key)?.[1];
    if (title) content.push({ text: title, bold: true, fontSize: 13, margin: [0, 8, 0, 3] });
    if (key === 'nextSteps' && f.decision) {
      content.push({
        text: [
          { text: outcomeLabel(f.decision), bold: true },
          ...(f.effectiveDate ? [' effective ', { text: dateLabel(f.effectiveDate), bold: true }] : []),
          '.',
        ],
        margin: [0, 5, 0, 5],
      });
      if (decisionText(f)) content.push({ text: decisionText(f), margin: [0, 0, 0, 5] });
    }
    for (const p of s.content || []) if (textOf(p).trim()) content.push(block(p));
  }
  content.push({
    unbreakable: true,
    stack: [
      { text: m.contact ? 'For questions, please contact ' + m.contact + '.' : '', margin: [0, 12, 0, 15] },
      ...(m.signature ? [{ image: m.signature, fit: [115, 45] }] : []),
      { text: m.signer?.name || '', bold: true },
      { text: m.signer?.title || '' },
    ],
  });
  const doc: any = {
    pageSize: 'A4',
    pageMargins: [54, 44, 54, 44],
    defaultStyle: { font: 'Letter', fontSize: 12, lineHeight: 1.13 },
    content,
  };
  const bytes = await renderPdf(doc);
  if (!m.annexes.length) return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const pdf = await PDFDocument.load(bytes);
  for (const { a, label } of inCitationOrder(m)) {
    const file = await read(a.path);
    // Captions are typeset with the memo font, including non-ASCII employee text.
    const caption: any = {
      pageSize: 'A4',
      pageMargins: [48, 35, 48, 40],
      defaultStyle: { font: 'Letter', fontSize: 13 },
      content: [
        { text: 'Annex ' + label, alignment: 'center', bold: true, fontSize: 16 },
        { text: a.caption, alignment: 'center', margin: [0, 6, 0, 12] },
      ],
    };
    if (file.type.startsWith('image/')) {
      caption.content.push({ image: await dataUrl(file), fit: [495, 590], alignment: 'center' });
    }
    const buffer = await renderPdf(caption);
    const labelDoc = await PDFDocument.load(buffer);
    for (const page of await pdf.copyPages(labelDoc, labelDoc.getPageIndices())) pdf.addPage(page);
    if (!file.type.startsWith('image/')) {
      const original = await PDFDocument.load(await file.arrayBuffer());
      // Embed the visible pages without importing file actions, annotations or private metadata.
      for (const originalPage of original.getPages()) {
        const [embedded] = await pdf.embedPages([originalPage]);
        const page = pdf.addPage([595.28, 841.89]);
        const scale = Math.min(555 / embedded.width, 801 / embedded.height);
        const w = embedded.width * scale,
          h = embedded.height * scale;
        page.drawPage(embedded, { x: (595.28 - w) / 2, y: (841.89 - h) / 2, width: w, height: h });
      }
    }
  }
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
}
