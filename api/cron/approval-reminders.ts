import { cronAuthorized, runDigest } from '../../server/approvalEmail.js';
export const config = { maxDuration: 300 };
export default async function handler(req: any, res: any) {
  if (req.method === 'POST' && ['document-code','document-pdf','document-sample'].includes(req.body?.kind)) {
    const {default: signingHandler} = await import('../../server/documentSigning.js');
    return signingHandler(req,res);
  }
  if (req.method === 'POST' && ['nte-prepare-pdf','nte-check-delivery','nte-verify-contact'].includes(req.body?.kind)) {
    const {default: nteCaseTools} = await import('../../server/nteCaseTools.js');
    return nteCaseTools(req,res);
  }
  if (req.method === 'POST' && req.body?.kind === 'nte-service') {
    const {default: serviceEmail} = await import('../../server/nteServiceEmailHandler.js');
    return serviceEmail(req, res);
  }
  res.setHeader('Cache-Control', 'no-store');
  if (!cronAuthorized(req.headers.authorization)) return res.status(401).json({ error: 'Unauthorized' });
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try { const result = await runDigest(); return res.status(result.status === 'failed' ? 503 : 200).json(result); }
  catch { return res.status(503).json({ error: 'Reminder run failed; review server configuration and delivery logs' }); }
}

