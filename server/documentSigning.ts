import { randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { env, serviceClient } from './approvalEmail.js';
import { renderServedNtePdf } from './nteServicePdf.js';
import { PDFDocument, PDFName, PDFDict, PDFStream } from 'pdf-lib';

const escape = (s: string) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('(', '&#40;')
    .replaceAll(')', '&#41;');
export async function finalPacket(data: any, path?: string) {
  const receipt = data.otp_required === false && data.mode === 'receipt';
  const title =
    '<h1 style="font-size:22px;font-weight:bold">' +
    escape(data.title) +
    '</h1><p>' +
    escape(data.employer) +
    '</p>';
  const records = data.steps
    .map((s: any) => {
      const time = new Date(s.signed).toLocaleString('en-PH', { timeZone: 'Asia/Manila' });
      const pen = s.ink
        ?.map(
          (line: number[][]) =>
            '<polyline points="' +
            line.map((p) => Number(p[0]) + ',' + Number(p[1])).join(' ') +
            '" fill="none" stroke="#132645" stroke-width="2"/>',
        )
        .join('');
      return (
        '<section style="margin-top:18px;border-top:1px solid #ccc;padding-top:12px;break-inside:avoid"><b>' +
        (s.position === 1 ? 'Employee' : 'Countersigner') +
        ' · ' +
        escape(s.name) +
        '</b><p>' +
        escape(s.statement) +
        '</p>' +
        (receipt
          ? ''
          : pen
            ? '<svg width="310" height="90" viewBox="0 0 480 140">' + pen + '</svg>'
            : '<p style="font-size:22px;font-style:italic">' + escape(s.name) + '</p>') +
        (receipt ? '<p>Receipt confirmed in HRIS · ' : '<p>Email verified · ') +
        escape(time) +
        ' Manila</p></section>'
      );
    })
    .join('');
  const html =
    '<div style="padding:22px 55px;line-height:1.5">' +
    (data.pdf
      ? ''
      : title +
        '<div style="margin-top:20px;white-space:pre-wrap">' +
        escape(data.body) +
        '</div><div style="break-before:page"></div>') +
    '<b style="color:#00756b">' +
    (receipt ? 'HRIS ACKNOWLEDGMENT / ' : 'ELECTRONIC SIGNATURES / ') +
    (data.mode === 'receipt' ? 'RECEIPT ONLY' : 'AGREEMENT') +
    '</b>' +
    title +
    '<p>Record ' +
    escape(data.id) +
    '</p><p style="font-size:12px">Original SHA-256 · ' +
    escape(data.fingerprint) +
    '</p>' +
    records +
    '</div>';
  const record = await renderServedNtePdf(html, path);
  if (!data.pdf) return record;
  const original = await PDFDocument.load(Buffer.from(data.pdf, 'base64'), { throwOnInvalidObject: true });
  for (const [, obj] of original.context.enumerateIndirectObjects()) {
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
      throw Error('Invalid PDF');
  }
  const out = await PDFDocument.create();
  for (const doc of [original, await PDFDocument.load(record)]) {
    for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
  }
  return out.save();
}

// The session resolves the signer. Request bodies cannot specify a destination, code, or document content.
export async function handleAction(
  kind: string,
  request: string,
  caller: any,
  admin: any,
  send = fetch,
  render = finalPacket,
) {
  const sample = kind === 'document-sample';
  const codeRequest = sample || kind === 'document-code';
  if (!codeRequest && kind !== 'document-pdf') return 400;
  if (typeof request !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request))
    return 400;
  const { data, error } = sample
    ? await caller.rpc('document_sample', { action: 'authorize', args: { id: request } })
    : await caller.rpc('doc_signing', {
        action: codeRequest ? 'challenge' : 'packet',
        args: { request },
      });
  if (error || !data) return 403;
  if (codeRequest) {
    const from = env('APPROVAL_EMAIL_FROM') || env('RESEND_FROM_EMAIL'),
      key = env('RESEND_API_KEY');
    if (!from || !key) return 503;
    const code = String(randomInt(100000, 1000000));
    const issued = await admin.rpc(sample ? 'document_sample_issue' : 'doc_issue_code', {
      p_request: request,
      p_person: data,
      p_code: code,
    });
    if (issued.error || !issued.data) return 429;
    const sent = await send('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
        ...(sample ? { 'Idempotency-Key': 'private-signing-test-' + request } : {}),
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        from,
        to: [issued.data],
        subject: sample ? 'TEST ONLY · Your HRIS signing code' : 'Your private HRIS signing code',
        text: sample
          ? 'TEST ONLY · Your code is ' +
            code +
            '.\n\nEnter it on the HRIS sample screen within 10 minutes. This test cannot sign a document or confirm receipt. Never share this code.'
          : 'Your code is ' +
            code +
            '. It expires in 10 minutes. Enter it only in HRIS to sign the document you reviewed. Never share this code. If you did not request it, contact HR.',
      }),
    });
    if (sample) {
      const provider = sent.ok ? (await sent.json()).id : null;
      const track = (status: string) =>
        admin.rpc('document_sample_delivery', { p_request: request, p_provider: provider, p_status: status });
      await track(sent.ok ? 'Accepted' : 'Failed');
      if (provider && /^[a-f0-9-]{36}$/i.test(provider)) {
        // Only delivery metadata is retained, never the message body.
        try {
          for (const delay of [1800, 3500]) {
            await new Promise((resolve) => setTimeout(resolve, delay));
            const receipt = await send('https://api.resend.com/emails/' + provider, {
              method: 'GET',
              headers: { Authorization: 'Bearer ' + key },
              signal: AbortSignal.timeout(4000),
            });
            if (!receipt.ok) break;
            const { id, last_event } = await receipt.json();
            const status = (
              {
                delivered: 'Delivered',
                bounced: 'Bounced',
                suppressed: 'Suppressed',
                delivery_delayed: 'Delayed',
              } as Record<string, string>
            )[last_event];
            if (id === provider && status) {
              await track(status);
              break;
            }
          }
        } catch {
          /* Preserve the initial acceptance result; never auto-resend. */
        }
      }
    }
    return sent.ok ? 200 : 503;
  }
  if (data.final) return 200;
  const pdf = await render(data);
  const result = await admin.rpc('doc_save_final', {
    p_request: request,
    p_pdf: Buffer.from(pdf).toString('base64'),
  });
  return result.data === true && !result.error ? 200 : 503;
}
export default async function signingHandler(req: any, res: any) {
  res.setHeader('Cache-Control', 'private, no-store');
  const bearer = req.headers.authorization;
  if (req.method !== 'POST' || typeof bearer !== 'string' || !bearer.startsWith('Bearer '))
    return res.status(401).json({ ok: false });
  try {
    const caller = createClient(
      env('SUPABASE_URL') || env('VITE_SUPABASE_URL'),
      env('SUPABASE_ANON_KEY') || env('VITE_SUPABASE_ANON_KEY'),
      {
        global: { headers: { Authorization: bearer } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
    const status = await handleAction(req.body.kind, req.body.request, caller, serviceClient());
    return res.status(status).json({ ok: status === 200 });
  } catch {
    return res.status(503).json({ ok: false });
  }
}
