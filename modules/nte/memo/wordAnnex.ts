import { renderPdf } from './pdf';
// Convert only the document body. No external resources, comments or Office metadata enter the copy.
export async function wordAnnexPdf(file: Blob) {
  const mammoth = await import('mammoth/mammoth.browser');
  const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const html = new DOMParser().parseFromString(result.value, 'text/html');
  function inline(node: Node): any {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
    const el = node as HTMLElement;
    return {
      text:
        el.tagName === 'BR'
          ? '\n'
          : Array.from(el.childNodes)
              .filter((n) => (n as Element).tagName !== 'IMG')
              .map(inline),
      ...(el.matches('strong,b') && { bold: true }),
      ...(el.matches('em,i') && { italics: true }),
      ...(el.matches('u') && { decoration: 'underline' }),
    };
  }
  function section(el: Element): any {
    if (el.tagName === 'TABLE') {
      const rows = Array.from(el.querySelectorAll(':scope>tbody>tr,:scope>tr,:scope>thead>tr')).map((tr) =>
        Array.from(tr.children).map((td) => ({ stack: Array.from(td.children).map(section) })),
      );
      if (rows.length) {
        const n = Math.max(...rows.map((r) => r.length));
        return {
          table: {
            widths: Array(n).fill('*'),
            body: rows.map((r) => [...r, ...Array(n - r.length).fill('')]),
          },
          margin: [0, 4, 0, 8],
        };
      }
    }
    if (el.matches('ol,ul'))
      return { [el.tagName.toLowerCase()]: Array.from(el.children).map(section), margin: [10, 2, 0, 6] };
    const stack: any[] = [
      {
        text: Array.from(el.childNodes).map(inline),
        bold: /^H[1-6]$/.test(el.tagName),
        margin: [0, 2, 0, 6],
      },
    ];
    for (const image of el.querySelectorAll('img')) {
      if (!/^data:image\/(png|jpeg);base64,/i.test(image.src))
        throw new Error('This Word file has an unsupported image. Attach a PDF export.');
      stack.push({ image: image.src, fit: [480, 650] });
    }
    return { stack };
  }
  const content = Array.from(html.body.children).map(section);
  if (!content.length) throw new Error('This Word file has no printable body. Attach a PDF export.');
  return new Blob(
    [
      await renderPdf({
        pageSize: 'A4',
        pageMargins: [50, 45, 50, 45],
        defaultStyle: { font: 'Letter', fontSize: 12 },
        content,
      }),
    ],
    { type: 'application/pdf' },
  );
}
