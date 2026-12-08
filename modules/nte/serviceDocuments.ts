import { jsPDF } from 'jspdf';
import { supabase } from '../../services/supabaseClient';
import { workflowRpc, phTime, validateAttachment } from './workflow';

export async function caseRequest(kind:string,nteId?:string) {
  const {data:{session}}=await supabase.auth.getSession();
  if (!session) throw Error('Sign in to continue.');
  const r=await fetch('/api/cron/approval-reminders',{method:'POST',headers:{
    Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'
  },body:JSON.stringify({kind,nteId}),cache:'no-store'});
  const result=await r.json();
  if(!r.ok) throw Error(result.error || 'The request could not be completed.');
  return result;
}

export function pdfUrl(content:string) {
  const bytes=Uint8Array.from(atob(content),ch=>ch.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
}
export async function issuedPdf(nteId:string) {
  let document=await workflowRpc('get_nte_document_archive',{p_nte_id:nteId});
  if(!document.pdf) {
    await caseRequest('nte-prepare-pdf',nteId);
    document=await workflowRpc('get_nte_document_archive',{p_nte_id:nteId});
  }
  if(!document.pdf) throw Error('The issued PDF is unavailable. Please retry.');
  return document;
}
export async function downloadIssued(nteId:string) {
  const document=await issuedPdf(nteId);
  const url=pdfUrl(document.pdf); const a=documentElementLink(url,document.number+'.pdf');
  a.click(); setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function documentElementLink(url:string,name:string) {
  const a=document.createElement('a'); a.href=url; a.download=name; return a;
}
export async function uploadServiceProof(nteId:string,file:File) {
  if(file.name.toLowerCase().endsWith('.eml')) {
    if(file.size>5*1024*1024) throw Error('The attachment must be 5 MB or smaller.');
  } else validateAttachment(file);
  const {data:{user}}=await supabase.auth.getUser();
  if(!user) throw Error('Sign in to upload service proof.');
  const path=[nteId,user.id,crypto.randomUUID(),file.name.replace(/[^a-z0-9._-]/gi,'_')].join('/');
  const {error}=await supabase.storage.from('nte-service-proof').upload(path,file,{upsert:false,contentType:file.name.toLowerCase().endsWith('.eml')?'message/rfc822':file.type});
  if(error) throw Error(error.message); return path;
}
export async function openServiceProof(path:string) {
  const {data,error}=await supabase.storage.from('nte-service-proof').createSignedUrl(path,60,{download:true});
  if(error) throw Error(error.message); const a=document.createElement('a');a.href=data.signedUrl;a.target='_blank';a.rel='noopener noreferrer';a.click();
}
export async function downloadSignedReceipt(nteId:string,attempt:string) {
  const r=await workflowRpc('get_nte_signed_receipt',{p_nte_id:nteId,p_attempt:attempt});
  const doc=new jsPDF(); doc.setFontSize(18);doc.text('Acknowledgment of receipt',18,24);
  doc.setFontSize(11);let y=38;
  for (const line of [r.number+'  |  Version '+r.version,r.name,phTime(r.signedAt),r.wording,r.method,'Witness: '+r.witness,'Location: '+r.location]) {
    const lines=doc.splitTextToSize(line,170);doc.text(lines,18,y);y+=lines.length*5+5;
  }
  doc.addImage(r.signature,'PNG',18,y,78,28);
  doc.setFontSize(8);doc.text('Issued PDF SHA-256: '+r.sha256,18,y+39);
  doc.save(r.number+'-receipt.pdf');
}
