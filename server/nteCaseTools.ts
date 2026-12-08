import { randomInt } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { env, serviceClient } from './approvalEmail.js';
import { renderServedNtePdf } from './nteServicePdf.js';

export default async function nteCaseTools(req: any, res: any) {
  res.setHeader('Cache-Control','private, no-store');
  const bearer = req.headers.authorization;
  if (req.method !== 'POST' || typeof bearer !== 'string' || !bearer.startsWith('Bearer ')) return res.status(401).json({error:'Sign in to HRIS.'});
  // Every read that determines access or recipient runs under the caller's JWT.
  const caller = createClient(env('SUPABASE_URL') || env('VITE_SUPABASE_URL'), env('SUPABASE_ANON_KEY') || env('VITE_SUPABASE_ANON_KEY'), {
    global:{headers:{Authorization:bearer}}, auth:{persistSession:false,autoRefreshToken:false},
  });
  const service = serviceClient();
  const {kind, nteId} = req.body;
  try {
    if (kind === 'nte-verify-contact') {
      const {data:contact,error} = await caller.rpc('my_nte_notice_contact');
      if (error || !contact?.employeeId) return res.status(403).json({error:'Active employee account required.'});
      if (contact.verified) return res.json({verified:true});
      const code = String(randomInt(100000,1000000));
      const challenge = await service.rpc('begin_nte_email_verification',{p_employee:contact.employeeId,p_code:code});
      if (challenge.error) return res.status(400).json({error:challenge.error.message});
      const sent = await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer '+env('RESEND_API_KEY'),'Content-Type':'application/json'},
        body:JSON.stringify({from:env('APPROVAL_EMAIL_FROM')||env('RESEND_FROM_EMAIL'),to:[challenge.data],
          subject:'Verify your HRIS notice email',text:'Your HRIS verification code is '+code+'. It expires in 10 minutes.'})});
      if (!sent.ok) throw Error();
      return res.json({sent:true});
    }
    if (typeof nteId!=='string' || !/^[a-f0-9-]{36}$/i.test(nteId)) return res.status(400).json({error:'Select a case.'});
    if (kind === 'nte-prepare-pdf') {
      const {data:doc,error} = await caller.rpc('get_nte_document_archive',{p_nte_id:nteId});
      if (error || !doc) return res.status(403).json({error:'Issued notice unavailable.'});
      if (!doc.pdf) {
        const pdf = await renderServedNtePdf(doc.html);
        const saved = await service.rpc('archive_nte_pdf',{p_nte_id:nteId,p_version:doc.version,p_pdf:Buffer.from(pdf).toString('base64')});
        if (saved.error) throw Error();
      }
      return res.json({ready:true});
    }
    if (kind === 'nte-check-delivery') {
      const {data:mail,error} = await caller.rpc('get_nte_service_email',{p_nte_id:nteId});
      if (error || !Array.isArray(mail?.history)) return res.status(403).json({error:'Case email history unavailable.'});
      for (const item of mail.history.filter((m:any)=>m.providerId && m.status!=='bounced')) {
        const response = await fetch('https://api.resend.com/emails/'+encodeURIComponent(item.providerId),{
          headers:{Authorization:'Bearer '+env('RESEND_API_KEY')},signal:AbortSignal.timeout(6000)});
        if (!response.ok) throw Error();
        const event:any = await response.json();
        if(event.id===item.providerId && typeof event.message_id==='string'){
          await service.rpc('note_nte_email_message_id',{p_provider_id:item.providerId,p_message_id:event.message_id});
        }
        if (event.id===item.providerId && ['delivered','bounced'].includes(event.last_event)) {
          const updated=await service.rpc('update_nte_email_delivery',{p_provider_id:item.providerId,p_state:event.last_event,p_reason:event.bounce?.message||null});
          if (updated.error) throw Error();
        }
      }
      return res.json({checked:true});
    }
    return res.status(400).json({error:'Unknown case action.'});
  } catch {
    return res.status(503).json({error:'Could not complete this request. Your case record was preserved. Please retry.'});
  }
}
