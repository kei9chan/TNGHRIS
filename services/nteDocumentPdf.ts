/** Export the saved notice shown in the viewer, never the surrounding HRIS page. */
export const ntePdfFilename = (code: string, employee: string) => {
  const safe = (value: string) => value.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0,100);
  return `${safe(code) || 'NTE'}-${safe(employee) || 'employee'}.pdf`;
};

type Span = { top: number; bottom: number };
export function noticePageSlices(height: number, pageHeight: number, spans: Span[]) {
  const pages: { y: number; height: number }[] = [];
  for (let y = 0; y < height;) {
    let end = Math.min(height, y + pageHeight);
    if (end < height) {
      // Keep text lines, images, table rows and signature blocks together when they fit.
      let previous: number;
      do {
        previous = end;
        for (const span of spans) {
          if (span.top > y + 1 && span.bottom - span.top <= pageHeight && span.top < end && span.bottom > end)
            end = Math.min(end, Math.floor(span.top));
        }
      } while (end < previous);
    }
    pages.push({ y, height: end - y });
    y = end;
  }
  return pages;
}

async function embedImages(root: HTMLElement) {
  await Promise.all(Array.from(root.querySelectorAll('img')).map(async image => {
    try {
      const src = image.currentSrc || image.src;
      if (!src) throw new Error('Missing image');
      if (!src.startsWith('data:')) {
        const response = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error('Image unavailable');
        const blob = await response.blob();
        image.src = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
      image.removeAttribute('srcset');
      image.loading = 'eager';
      await image.decode();
      if (!image.naturalWidth) throw new Error('Empty image');
    } catch {
      throw new Error('A logo or signature could not be loaded. Refresh the notice and retry the PDF download.');
    }
  }));
}

export async function buildNteDocumentPdf(source: HTMLElement, title: string) {
  if (!source?.textContent?.trim()) throw new Error('The saved NTE document is empty. Ask HR to check this notice before downloading.');
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const host = document.createElement('div');
  host.dataset.ntePdfExport = 'true';
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, { position: 'absolute', left: '-12000px', top: '0', width: '816px', background: '#fff', color: '#1e293b', colorScheme: 'light', font: '14px Arial, sans-serif' });
  const clone = source.cloneNode(true) as HTMLElement;
  Object.assign(clone.style, { width: '816px', height: 'auto', maxHeight: 'none', overflow: 'visible', transform: 'none', margin: '0' });
  clone.querySelectorAll('script,iframe,object,embed,form').forEach(node => node.remove());
  for (const element of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
    for (const attribute of Array.from(element.attributes)) if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
  }
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    await document.fonts.ready;
    await embedImages(clone);
    const rect = clone.getBoundingClientRect();
    const width = Math.ceil(Math.max(rect.width, clone.scrollWidth));
    const height = Math.ceil(Math.max(rect.height, clone.scrollHeight));
    if (!width || !height) throw new Error('The NTE preview is not ready. Refresh and retry.');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title, subject: 'Notice to Explain', creator: 'TNG HRIS' });
    const margin = 8;
    const printableWidth = 210 - margin * 2;
    const pageHeight = Math.floor((297 - margin * 2) * width / printableWidth);
    const spans: Span[] = [];
    const add = (r: DOMRect) => { if (r.height && r.width) spans.push({ top: r.top - rect.top, bottom: r.bottom - rect.top }); };
    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      Array.from(range.getClientRects()).forEach(add);
    }
    clone.querySelectorAll<HTMLElement>('img,tr,[data-nte-signature-block],[style*="break-inside"],[style*="breakInside"]').forEach(node => add(node.getBoundingClientRect()));
    const pages = noticePageSlices(height, pageHeight, spans);
    for (const [index, page] of pages.entries()) {
      // Capture one page at a time so long notices do not exceed mobile canvas limits.
      const canvas = await html2canvas(clone, { backgroundColor: '#ffffff', scale: 2, logging: false, useCORS: true, width, height: page.height, y: page.y, scrollX: 0, scrollY: 0 });
      if (!canvas.width || !canvas.height) throw new Error('PDF rendering returned an empty page. Please retry.');
      if (index) pdf.addPage();
      pdf.addImage(canvas, 'PNG', margin, margin, printableWidth, page.height * printableWidth / width, undefined, 'FAST');
      pdf.setFontSize(8);
      pdf.setTextColor(100);
      pdf.text(`${index + 1} / ${pages.length}`, 202, 294, { align: 'right' });
      canvas.width = canvas.height = 0;
    }
    return pdf;
  } finally {
    host.remove();
  }
}

export async function downloadNtePdf(source: HTMLElement, code: string, employee: string) {
  const pdf = await buildNteDocumentPdf(source, code || 'Notice to Explain');
  await pdf.save(ntePdfFilename(code, employee), { returnPromise: true });
}
