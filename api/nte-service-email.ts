import {serviceClient,env} from '../server/approvalEmail.js';
import {deliverServiceEmail} from '../server/nteServiceEmail.js';
import {renderServedNtePdf} from '../server/nteServicePdf.js';
export const config={maxDuration:120};
export default async function handler(req:any,res:any){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({error:'method_not_allowed'});
  const token=req.body?.token;
  if(typeof token!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token))return res.status(401).json({error:'unauthorized'});
  try{
    // The queue issues a short-lived, one-use token. RPCs are service-role only;
    // callers cannot supply recipients, HTML, an attachment, or a notice ID.
    const result=await deliverServiceEmail(serviceClient(),token,{render:renderServedNtePdf,from:env('APPROVAL_EMAIL_FROM')||env('RESEND_FROM_EMAIL'),key:env('RESEND_API_KEY')});
    return res.status(result.status==='unavailable'?401:result.status==='sent'?200:503).json(result);
  }catch{return res.status(503).json({error:'delivery_state_unconfirmed'});}
}
