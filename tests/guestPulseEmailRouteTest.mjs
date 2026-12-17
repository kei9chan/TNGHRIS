import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';
const dir=new URL('../node_modules/.guest-pulse-route-tests/',import.meta.url);const originalFetch=globalThis.fetch;
try{
 for(const path of ['api/cron/schedule-compliance','server/theftFiles','server/phonePush','server/checklistMail','server/guestPulseEmail','server/approvalEmail','server/noticeEmail']){const out=new URL(path+'.js',dir);fs.mkdirSync(new URL('.',out),{recursive:true});fs.writeFileSync(out,ts.transpileModule(fs.readFileSync(new URL('../'+path+'.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);}
 Object.assign(process.env,{SUPABASE_URL:'https://test.supabase.co',SUPABASE_ANON_KEY:'anon-key',SUPABASE_SERVICE_ROLE_KEY:'service-key',CRON_SECRET:'cron-secret',APP_BASE_URL:'https://hris.example.com',APPROVAL_EMAIL_FROM:'HRIS <hris@example.com>',RESEND_API_KEY:'test-provider'});
 const handler=(await import(new URL('api/cron/schedule-compliance.js',dir))).default;
 let allowed=false;const calls=[];
 globalThis.fetch=async(url,options)=>{const name=String(url).split('/').pop();calls.push(name);const value=name==='guest_pulse_email_access'?allowed:null;return new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});};
 async function run(method,authorization){const res={code:0,setHeader(){},status(n){this.code=n;return this;},json(data){this.body=data;return this;}};await handler({method,query:{report:'guest-pulse'},headers:authorization?{authorization}:{}},res);return res;}
 assert.equal((await run('POST')).code,401);assert.equal(calls.length,0);
 assert.equal((await run('POST','Bearer employee-token')).code,403);assert.deepEqual(calls,['guest_pulse_email_access']);calls.length=0;
 allowed=true;assert.equal((await run('POST','Bearer bod-token')).code,200);assert.deepEqual(calls,['guest_pulse_email_access','guest_pulse_queue_weekly_email','guest_pulse_claim_weekly_email']);calls.length=0;
 assert.equal((await run('GET','Bearer wrong')).code,401);assert.equal(calls.length,0);
 assert.equal((await run('GET','Bearer cron-secret')).code,200);assert.deepEqual(calls,['guest_pulse_queue_weekly_email','guest_pulse_claim_weekly_email']);
 console.log('Guest Pulse email route: BOD authorization, cron authorization and isolated catch-up passed.');
}finally{globalThis.fetch=originalFetch;fs.rmSync(dir,{recursive:true,force:true});}
