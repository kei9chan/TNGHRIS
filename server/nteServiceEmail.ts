import {createHash} from 'node:crypto';

export function serviceMessage(snapshot: any) {
  const date = new Intl.DateTimeFormat('en-PH', {timeZone:'Asia/Manila',year:'numeric',month:'long',day:'numeric'}).format(new Date(snapshot.servedAt));
  if (snapshot.subject) {
    const ref = snapshot.number || snapshot.nteId;
    const unit = snapshot.businessUnit || 'Business unit unspecified';
    const intro = `Attached is your copy of the Notice to Explain served on ${date}, reference ${ref}. Please refer to the notice for the instructions and deadline for submitting your explanation.`;
    const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
    return {
      subject: snapshot.subject,
      reply_to: snapshot.replyTo,
      headers: {'X-Entity-Ref-ID': snapshot.nteId},
      text: `Dear ${snapshot.firstName},\n\n${intro}\n\nHuman Resources\n${unit}`,
      html: `<div style="max-width:560px;margin:auto;font:16px/1.55 Arial,sans-serif;color:#243244"><div style="background:#332451;color:white;padding:20px"><strong>Notice to Explain</strong><br>${escape(ref)}</div><div style="padding:20px"><p>Dear ${escape(snapshot.firstName)},</p><p>${escape(intro)}</p><p>Human Resources<br>${escape(unit)}</p></div></div>`,
    };
  }
  // In-flight legacy messages retain their original subject and payload.
  return {
    subject: 'Confidential | Notice to Explain',
    text: `Dear ${snapshot.firstName},\n\nAttached is a copy of the Notice to Explain served to you on ${date}. Please refer to the notice for instructions and the deadline for submitting your written explanation.\n\nIf you fail to submit your written explanation within the period stated in the notice, you will be deemed to have waived your opportunity to submit a written explanation. The Company will then resolve the matter based on the incident report and available evidence.\n\nThank you,\n\nHuman Resources Department`,
  };
}

// Persist the entire provider payload before attempting a send. A retry must use
// the same bytes, sender, recipients and idempotency key, even after an NTE edit.
export function servicePayload(snapshot: any, pdf: Uint8Array, from: string) {
  const bytes = Buffer.from(pdf);
  if(bytes.subarray(0,5).toString()!=='%PDF-' || bytes.length>8*1024*1024) throw Error('pdf_invalid');
  return {payload:{from,to:snapshot.to,cc:snapshot.cc,...serviceMessage(snapshot),attachments:[{
    filename: `Notice_to_Explain_${String(snapshot.number||snapshot.nteId).replace(/[^a-zA-Z0-9_-]/g,'_')}.pdf`,
    content:bytes.toString('base64'),content_type:'application/pdf',
  }]}, hash:createHash('sha256').update(bytes).digest('hex')};
}

export async function deliverServiceEmail(client:any, token:string, options:{render:(html:string)=>Promise<Uint8Array>,from:string,key:string,fetcher?:typeof fetch}) {
  const rpc=async(name:string,args:any)=>{const {data,error}=await client.rpc(name,args);if(error)throw Error('database_failed');return data;};
  const claim=await rpc('claim_nte_service_email',{p_token:token});
  if(!claim)return {status:'unavailable'};
  let provider:string|null=null, failure:string|null=null, internetId:string|null=null;
  try {
    if(!options.from||!options.key)throw Error('mail_provider_unconfigured');
    let payload=claim.payload;
    if(!payload){
      const frozen=servicePayload(claim.snapshot,claim.archivedPdf ? Buffer.from(claim.archivedPdf,'base64') : await options.render(claim.snapshot.html),options.from);
      payload=await rpc('prepare_nte_service_email',{p_token:token,p_payload:frozen.payload,p_pdf_hash:frozen.hash});
      if(!payload)throw Error('lease_expired');
    }
    if(!await rpc('begin_nte_service_email_send',{p_token:token}))throw Error('retry_window_ended');
    const response=await (options.fetcher||fetch)('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:`Bearer ${options.key}`,'Content-Type':'application/json','Idempotency-Key':`nte-service/${claim.id}`},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(15000),
    });
    const result:any=await response.json().catch(()=>({}));
    if(response.ok&&typeof result.id==='string'){
      provider=result.id;
      if(typeof result.message_id==='string') internetId=result.message_id;
    }
    else failure=`mail_provider_${response.status}`;
  }catch(e){
    const code=e instanceof Error?e.message:'';
    failure=['mail_provider_unconfigured','pdf_invalid','pdf_render_failed','pdf_render_stylesheet','pdf_render_browser','pdf_render_document','pdf_render_images','pdf_render_print','pdf_external_image','lease_expired','retry_window_ended','database_failed'].includes(code)?code:'delivery_unconfirmed';
  }
  // If this write fails, the lease expiry handler records an unconfirmed send.
  // It never resets the provider-attempt timestamp or creates a new send key.
  if(!await rpc('finish_nte_service_email',{p_token:token,p_provider:provider,p_error:failure}))throw Error('delivery_state_not_saved');
  if(provider&&internetId) await rpc('note_nte_email_message_id',{p_provider_id:provider,p_message_id:internetId}).catch(()=>{});
  return {status:provider?'sent':'failed'};
}
