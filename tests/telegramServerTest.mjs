import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {randomUUID} from 'node:crypto';
// Compile the server modules into a temporary ignored directory so .js imports resolve as in Vercel.
const dir=new URL('../node_modules/.telegram-tests/',import.meta.url);fs.mkdirSync(dir,{recursive:true});
for(const file of ['phonePush','telegram','telegramRoute','telegram-webhookRoute','telegram-dispatchRoute']) fs.writeFileSync(new URL(`${file}.js`,dir),ts.transpileModule(fs.readFileSync(new URL(`../server/${file}.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
process.env.TELEGRAM_BOT_TOKEN='test-token';process.env.PHONE_PUSH_SIGNING_SECRET='test-signing';
const {validWebhook,webhookSecret,validDispatch,drainTelegram,telegramSend}=await import(new URL('telegram.js',dir));
const {signPush}=await import(new URL('phonePush.js',dir));
assert.ok(validWebhook(webhookSecret()));for(const value of [null,'bad','é'.repeat(64),'a'.repeat(64)])assert.equal(validWebhook(value),false);
const timestamp=Math.floor(Date.now()/1000),nonce=randomUUID();const signature=signPush(timestamp,nonce,'telegram:dispatch','{}');
assert.ok(validDispatch({timestamp,nonce,signature}));assert.equal(validDispatch({timestamp:1,nonce,signature}),false);assert.equal(validDispatch({timestamp,nonce,signature:signPush(timestamp,nonce,'dispatch','{}')}),false);
const jobs=[{id:'1',lease:'l1',chat_id:'123',kind:'test'},{id:'2',lease:'l2',chat_id:'456',kind:'notification'}],calls=[],sent=[];
const result=await drainTelegram(undefined,async(action,args)=>{calls.push({action,args});return action==='claim'?jobs:{ok:true};},async(chat,text)=>{sent.push({chat,text});return chat==='123'?'sent':'blocked';});
assert.deepEqual(result,{accepted:1,total:2});assert.equal(calls.filter(x=>x.action==='finish').length,2);assert.match(sent[0].text,/connection is working/);assert.match(sent[1].text,/new notification/);
for(const name of ['telegramRoute','telegram-webhookRoute','telegram-dispatchRoute']) {
 const handler=(await import(new URL(name+'.js',dir))).default;
 const res={code:0,setHeader(){},status(code){this.code=code;return this;},json(value){return value;}};
 await handler({method:'POST',headers:{},body:{}},res);assert.equal(res.code,401);
 await handler({method:'GET',headers:{},body:{}},res);assert.equal(res.code,405);
}
const originalFetch=globalThis.fetch;
try {
 globalThis.fetch=async(url,options)=>{const body=JSON.parse(options.body);assert.equal(body.chat_id,'123');assert.equal(body.protect_content,true);assert.equal(body.reply_markup.inline_keyboard[0][0].url,'https://hris.thenextperience.com/notifications');return {json:async()=>({ok:true})};};assert.equal(await telegramSend('123','Test'),'sent');
 globalThis.fetch=async()=>({json:async()=>({ok:false,error_code:403})});assert.equal(await telegramSend('123','Test'),'blocked');
 globalThis.fetch=async()=>({json:async()=>({ok:false,error_code:429})});assert.equal(await telegramSend('123','Test'),'retry');
 globalThis.fetch=async()=>{throw new Error('network');};assert.equal(await telegramSend('123','Test'),'retry');
} finally {globalThis.fetch=originalFetch;fs.rmSync(dir,{recursive:true,force:true});}
console.log('Telegram server tests passed: webhook forgery, dispatch signatures/expiry, delivery content, provider failures and lease completion.');
