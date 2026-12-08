import { createHash, createHmac, randomUUID } from 'node:crypto';
import { pushClient, signPush } from './phonePush.js';
import { drainTelegram } from './telegram.js';
import { theftFiles } from './theftFiles.js';
import { normalizeGcash } from '../utils/theftClaim.js';

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function validPhoto(value: unknown) {
  return value===null || (typeof value==='string' && value.length<=682668 && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value));
}
function nonempty(value: unknown,max:number) {
  return typeof value==='string' && value.length<=max && value.trim().length>0;
}
function validReport(body:any) {
  return nonempty(body.location,160) && nonempty(body.observation,3000)
    && (body.incident_type === undefined || body.incident_type === 'theft' || body.incident_type === 'food_drink')
    && ((body.timing==='live' && body.when===null) || (body.timing==='earlier' && nonempty(body.when,160)))
    && typeof body.claim_digest==='string' && /^[a-f0-9]{64}$/.test(body.claim_digest) && validPhoto(body.photo)
    && (body.past_amount===undefined || (Number.isSafeInteger(body.past_amount) && body.past_amount>0 && body.past_amount<=2147483647))
    && (body.offered_amount===undefined || (Number.isInteger(body.offered_amount) && body.offered_amount>0 && body.offered_amount<=2147483647));
}
function signedArgs(time:number,scope:string,fields:Record<string,unknown>) {
  const nonce=randomUUID(),payload=JSON.stringify(fields);
  return {p_time:time,p_nonce:nonce,p_payload:payload,p_signature:signPush(time,nonce,scope,payload)};
}
function rateBucket(req:any,time:number,scope:string) {
  const secret=process.env.PHONE_PUSH_SIGNING_SECRET?.trim();
  if(!secret)throw Error();
  const network=req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  return createHmac('sha256',secret).update(scope+'/'+Math.floor(time/600)+'/'+String(network).split(',')[0].trim()).digest('hex');
}
async function claim(req:any,res:any,time:number) {
  const {action,entry,body,photo,code}=req.body;
  if(!['lookup','reply','photo','recipient'].includes(action) || typeof code!=='string' || code.length>100)
    return res.status(400).json({error:'Enter the private code from your receipt.'});
  const normalized=code.replace(/[\s-]/g,'').toUpperCase();
  if(!/^[0-9A-F]{32}$/.test(normalized))return res.status(400).json({error:'Enter all 32 characters of your claim code.'});
  if(action!=='lookup' && (typeof entry!=='string' || !uuid.test(entry)))return res.status(400).json({error:'Reopen the claim and try again.'});
  if(action==='reply' && (typeof body!=='string'||body.length>3000||!validPhoto(photo)||(!body.trim()&&!photo)))
    return res.status(400).json({error:'Add a message or photo before sending.'});
  const number=action==='recipient'?normalizeGcash(req.body.number):null;
  if(action==='recipient'&&(!number||!Number.isSafeInteger(req.body.version)||req.body.version<1))
    return res.status(400).json({error:'Check the GCash mobile number and reopen your claim if needed.'});
  const claim_digest=createHash('sha256').update(normalized).digest('hex');
  const bucket=rateBucket(req,time,action==='recipient'?'theft-recipient':action==='reply'?'theft-reply':'theft-lookup');
  const fields={action,claim_digest,bucket,...(action!=='lookup'?{entry}:{}),...(action==='reply'?{body:body.trim(),photo}:{}),...(action==='recipient'?{number,version:req.body.version}:{})};
  const {data,error}=await pushClient().rpc('theft_claim_access',signedArgs(time,'theft:claim',fields));
  if(error?.code==='22023')return res.status(400).json({error:'Check the message and evidence photo.'});
  if(error?.code==='23505')return res.status(409).json({error:'This reply has already been used. Refresh the claim before retrying.'});
  if(error||!data)throw Error();
  if(data.error==='rate_limit')return res.status(429).json({error:'Too many attempts. Try again shortly.'});
  if(data.error==='payout_changed')return res.status(409).json({error:'Your payout status changed. Refresh the claim to see whether you can still update the recipient.'});
  if(data.error==='closed')return res.status(409).json({error:'BOD has confirmed this report. Refresh your claim to see the decision.'});
  if(data.error)return res.status(404).json({error:'Claim or photo unavailable. Check your private code.'});
  return res.status(200).json(data);
}

export default async function theftIntake(req:any,res:any) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  try {
    const urlUnits=new URL(req.url||'/', 'http://localhost').searchParams.getAll('unit');
    const linkUnit=urlUnits.length>1 ? null : req.query?.unit ?? urlUnits[0];
    const scoped=typeof linkUnit==='string' && uuid.test(linkUnit);
    if(req.method==='GET') {
      if(!scoped)return res.status(400).json({error:'Open the link or QR code for your venue.'});
      const {data,error}=await pushClient().rpc('theft_reporting_unit',{p_unit:linkUnit}).maybeSingle();
      if(error)throw Error();
      if(!data)return res.status(404).json({error:'This venue link is unavailable.'});
      return res.status(200).json({unit:data});
    }
    if(req.method!=='POST')return res.status(405).json({error:'Use GET or POST.'});
    if(!String(req.headers['content-type']||'').startsWith('application/json'))return res.status(415).json({error:'Use a JSON request.'});
    if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)return res.status(403).json({error:'Open the HRIS reporting page to submit.'});
    if(!req.body||typeof req.body!=='object'||Array.isArray(req.body))return res.status(400).json({error:'Check the request.'});
    const time=Math.floor(Date.now()/1000);
    if(typeof req.body.action==='string'&&req.body.action.startsWith('files-'))return await theftFiles(req,res);
    if('action' in req.body)return await claim(req,res,time);
    if(!scoped || ('unit' in req.body && req.body.unit!==linkUnit))
      return res.status(400).json({error:'Open the link or QR code for your venue.'});
    if(!validReport(req.body))return res.status(400).json({error:'Check the unit, timing, location, description and photo.'});
    const {timing,location,observation,when,photo,claim_digest,offered_amount}=req.body;
    const fields={unit:linkUnit,timing,...(req.body.incident_type === 'food_drink' ? { incident_type: 'food_drink' } : {}),location:location.trim(),observation:observation.trim(),when:when?.trim()||null,photo,claim_digest,
      ...(offered_amount===undefined?{}:{offered_amount}),...(timing==='live' && req.body.past_amount!==undefined?{past_amount:req.body.past_amount}:{}),bucket:rateBucket(req,time,'theft-rate')};
    const {data,error}=await pushClient().rpc('theft_intake_submit',signedArgs(time,'theft:intake',fields));
    if(error) {
      if(error.code==='P0413')return res.status(412).json({error:'Food and drink reporting is unavailable for this business unit. Review the current options.'});
      if(error.code==='P0412')return res.status(412).json({error:'Live reporting has been turned off for this business unit. Past incidents can still be reported.'});
      if(error.code==='P0409')return res.status(412).json({error:'The reward changed. Review the updated amount and submit again.'});
      if(error.code==='P0429')return res.status(429).json({error:'Too many reports in a short period. Please try again shortly.'});
      if(error.code==='22023')return res.status(400).json({error:'Check the selected unit and report details, then try again.'});
      if(error.code==='23505')return res.status(409).json({error:'The original report with this claim code was already received.'});
      throw Error();
    }
    if(data.job)try{await drainTelegram(data.job);}catch{/* The queued alert remains eligible for the HRIS worker. */}
    return res.status(200).json({received_at:data.received_at});
  } catch {
    return res.status(503).json({error:'The reporting service is unavailable. Please retry from this page.'});
  }
}
