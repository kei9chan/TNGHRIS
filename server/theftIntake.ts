import { createHmac, randomUUID } from 'node:crypto';
import { pushClient, signPush } from './phonePush.js';
import { drainTelegram } from './telegram.js';

type Intake = { unit: string; timing: 'live'|'earlier'; location: string; observation: string; when: string|null; photo: string|null; claim_digest: string };
function valid(body: any): body is Intake {
  const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  return body && typeof body === 'object' && !Array.isArray(body)
    && typeof body.unit === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.unit)
    && text(body.location,160) && text(body.observation,3000)
    && ((body.timing === 'live' && body.when === null) || (body.timing === 'earlier' && text(body.when,160)))
    && typeof body.claim_digest === 'string' && /^[a-f0-9]{64}$/.test(body.claim_digest)
    && (body.photo === null || (typeof body.photo === 'string' && body.photo.length <= 682668 && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(body.photo)));
}

export default async function theftIntake(req: any, res: any) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  try {
    const client = pushClient();
    if (req.method === 'GET') {
      const {data,error} = await client.rpc('theft_intake_units');
      if (error) throw Error();
      return res.status(200).json({units:data});
    }
    if (req.method !== 'POST') return res.status(405).json({error:'Use GET or POST.'});
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return res.status(415).json({error:'Use a JSON report.'});
    if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({error:'Open the HRIS reporting page to submit.'});
    if (!valid(req.body)) return res.status(400).json({error:'Check the business unit, timing, location, description and photo.'});

    const secret = process.env.PHONE_PUSH_SIGNING_SECRET?.trim();
    if (!secret) throw Error();
    const time = Math.floor(Date.now()/1000);
    // Vercel overwrites this header. Keep the rotating abuse counter separate from case data.
    const network = req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const bucket = createHmac('sha256',secret).update('theft-rate/'+Math.floor(time/600)+'/'+String(network).split(',')[0].trim()).digest('hex');
    const {unit,timing,location,observation,when,photo,claim_digest} = req.body;
    const payload = JSON.stringify({unit,timing,location:location.trim(),observation:observation.trim(),when:when?.trim() || null,photo,claim_digest,bucket});
    const nonce = randomUUID();
    const {data,error} = await client.rpc('theft_intake_submit',{p_time:time,p_nonce:nonce,p_payload:payload,p_signature:signPush(time,nonce,'theft:intake',payload)});
    if (error) {
      if (error.code === 'P0429') return res.status(429).json({error:'Too many reports in a short period. Please try again shortly.'});
      if (error.code === '22023') return res.status(400).json({error:'Check the selected unit and report details, then try again.'});
      if (error.code === '23505') return res.status(409).json({error:'The original report with this claim code was already received.'});
      throw Error();
    }
    if (data.job) {
      // Already committed. The HRIS worker retries queued alerts if direct delivery is unavailable.
      try { await drainTelegram(data.job); } catch { /* Keep the receipt available. */ }
    }
    return res.status(200).json({received_at:data.received_at});
  } catch {
    return res.status(503).json({error:'The reporting service is unavailable. Please retry from this page.'});
  }
}
