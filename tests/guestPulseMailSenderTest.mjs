import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const dir=new URL('../node_modules/.guest-pulse-email-tests/',import.meta.url);fs.mkdirSync(dir,{recursive:true});
try {
 fs.writeFileSync(new URL('approvalEmail.js',dir),`export const env=k=>k==='APP_BASE_URL'?'https://hris.thenextperience.com':'HRIS <hris@example.com>';export const rpc=(db,name,args)=>db.rpc(name,args);export const validEmail=e=>e.includes('@');export const sendResend=(mail,key)=>globalThis.testSend(mail,key);`);
 fs.writeFileSync(new URL('checklistMail.js',dir),ts.transpileModule(fs.readFileSync(new URL('../server/checklistMail.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
 fs.writeFileSync(new URL('guestPulseEmail.js',dir),ts.transpileModule(fs.readFileSync(new URL('../server/guestPulseEmail.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
 const {deliverChecklistMail}=await import(new URL('checklistMail.js',dir));let claimed=false;const calls=[];
 globalThis.testSend=async(mail,key)=>{assert.equal(mail.to[0],'board@example.com');assert.match(mail.text,/view=Guest\+Pulse&pulseWeek=2026-11-23/);assert.equal(key,'ops-checklist-report1');assert.match(mail.html,/GUEST PULSE/);assert.match(mail.html,/Guests|Guest ratings/);return 'provider-accepted';};
 const db={rpc:async(name,args)=>{calls.push(name);if(name==='guest_pulse_claim_weekly_email'){if(claimed)return null;claimed=true;return {id:'report1',token:'lease',email:'board@example.com',subject:'Guest Pulse · Weekly feedback report · 2026-11-23 to 2026-11-29',message:'Test BU · Test restaurant\n21 responses · 1 manager requests\nRatings (out of 5):\nFood: 4.67 (21 ratings)'};}if(name==='ops_finish_checklist_mail'){assert.equal(args.p_provider,'provider-accepted');assert.equal(args.p_token,'lease');}}};
 assert.deepEqual(await deliverChecklistMail(db,true),{sent:1,failed:0});assert.ok(!calls.includes('ops_queue_checklist_mail'));assert.ok(!calls.includes('ops_claim_checklist_mail'));
 console.log('Guest Pulse mail sender: exact report link, recipient, idempotency, audit and catch-up isolation passed.');
}finally{delete globalThis.testSend;fs.rmSync(dir,{recursive:true,force:true});}
