import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {build} from 'esbuild';

const venue=randomUUID(), other=randomUUID();
const bundle=await build({entryPoints:['server/theftIntake.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{
  name:'intake-fixture',
  setup(b){
    b.onResolve({filter:/^\.\/(phonePush|telegram|theftFiles)\.js$/},a=>({path:a.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
      export const drainTelegram=async()=>{},theftFiles=async()=>{},signPush=()=>'fixture';
      export const pushClient=()=>({rpc:(name,args)=>{
        if(name==='theft_reporting_unit')return {maybeSingle:()=>({data:{id:args.p_unit}})};
        if(name==='theft_intake_submit')return {data:{received_at:JSON.parse(args.p_payload).unit}};
        throw Error(name);
      }});
    `}));
  }
}]});
const {default:handler}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
process.env.PHONE_PUSH_SIGNING_SECRET='local-fixture';
const report={timing:'earlier',when:'Yesterday',location:'Fixture',observation:'Test report',claim_digest:'0'.repeat(64),photo:null};
async function run(query,body){
  const response={setHeader(){},status(code){this.code=code;return this;},json(value){this.body=value;}};
  await handler({method:body?'POST':'GET',url:'/api/report-theft',headers:{'content-type':'application/json'},query,body},response);
  return response;
}
assert.equal((await run({})).code,400);
assert.equal((await run({unit:[venue,other]})).code,400);
assert.deepEqual((await run({unit:venue})).body,{unit:{id:venue}});
assert.equal((await run({},{...report,unit:venue})).code,400);
assert.equal((await run({unit:venue},{...report,unit:other})).code,400);
assert.equal((await run({unit:venue},report)).body.received_at,venue);
console.log('Passed scoped intake, venue mismatch rejection and routing from the link.');
