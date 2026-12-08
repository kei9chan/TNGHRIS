// Exercise the real components at their post-fetch render state, without live HR mutations.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
const receipt={nte_id:'test-case',received_at:'2026-09-08T10:00:00Z',deadline_exclusive:'2026-09-13T16:00:00Z'};
const decision={id:'test-decision',status:'Pending Approval',resolution_type:'Written Warning',review_fields:null,approver_steps:null};
const scenarios=[
 ['unissued','NTEWorkflowPanel',{published:false,events:[]},/Pending issuance/],
 ['awaiting receipt','NTEWorkflowPanel',{published:true,isRecipient:true,receipt:{nte_id:null,received_at:null,deadline_exclusive:null},events:null},/Confirm receipt/],
 ['HR follow-up','NTEWorkflowPanel',{published:true,canRecordService:true,receipt:null,events:[]},/Record personal service/],
 ['reply window','NTEWorkflowPanel',{published:true,isRecipient:true,receipt,canRespond:true,events:[]},/Written explanation due/],
 ['non-submission','NTEWorkflowPanel',{published:true,receipt:{...receipt,closed_at:'2026-09-14',non_submission_notice:'No response received'},events:[]},/No Response/],
 ['null decision','NoticeDecision',{decision:null},/No issued decision/],
 ['SQL null composite','NoticeDecision',{decision:{id:null,status:null,review_fields:null,approver_steps:null}},/No issued decision/],
 ['legacy decision','NoticeDecision',{decision},/Not recorded/],
 ['review draft','NoticeDecision',{canReview:true,decision:{...decision,status:'Draft'}},/Submit for Approval/],
 ['approver','NoticeDecision',{canApprove:true,decision},/Approve decision/],
 ['employee acknowledgment','NoticeDecision',{isEmployee:true,decision:{...decision,status:'Pending Acknowledgement'}},/Acknowledge Notice of Decision/],
 ['suspension','NoticeDecision',{canReview:true,decision:{...decision,resolution_type:'Suspension'},implementation:{resolution_id:'test-decision',schedule_status:'TBA',status:'Decision Issued',scheduled_dates:[]}},/Confirm and send schedule/],
 ['ATD','NoticeDecision',{isEmployee:true,decision:{...decision,status:'Acknowledged',resolution_type:'Salary Deduction'}},/Sign Authority to Deduct/],
];
for(const [name,component,state,expected] of scenarios){
 const rpc=component==='NoticeDecision'?'get_nod_workflow':'get_nte_response_workflow';
 const result=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ThemeProvider} from './context/ThemeContext';import C from './modules/nte/${component}';export default renderToStaticMarkup(<ThemeProvider><C nte={{id:'test-case',body:'<p>Issued notice</p>',employeeResponse:''}} people={[]} nteId="test-case" refresh={0} onChanged={()=>{}}/></ThemeProvider>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,loader:{'.css':'empty','.woff':'dataurl','.woff2':'dataurl'},platform:'node',format:'cjs',external:['react','react-dom/server','react/jsx-runtime','jspdf','pdfmake','pdfmake/*'],plugins:[{name:'post-fetch-state',setup(b){
  b.onLoad({filter:new RegExp('modules/nte/'+component+'\\.tsx$')},async args=>({contents:`import {normalizeWorkflow} from './workflow';\n`+(await readFile(args.path,'utf8')).replace('useState<any>(null)',`useState<any>(normalizeWorkflow('${rpc}',${JSON.stringify(state)}))`),loader:'tsx'}));
  b.onLoad({filter:/hooks\/useAuth\.tsx?$/},()=>({contents:"export const useAuth=()=>({user:null});",loader:'ts'}));
  if(name==='review draft') b.onLoad({filter:/MemoEditor\.tsx$/},async args=>({contents:(await readFile(args.path,'utf8')).replace('useState<CaseContext>()','useState<CaseContext>({"name":"Test Employee","position":"Staff","unit":"Test BU","number":"NTE-TEST","irNumber":1,"details":"Fixture allegation","category":"Conduct","body":"<p>Issued notice</p>","response":"","issued":"2026-09-01","signers":[],"prior":[],"reviewNotes":[]})').replace('useState<Memo>()','useState<Memo>({"caseId":"test-case","version":1,"name":"Test Employee","position":"Staff","company":"Test BU","date":"2026-09-01","logo":"","signer":null,"cc":[],"contact":"HR","priorId":"","doc":{"type":"doc","content":[]},"annexes":[]})'),loader:'tsx'}));
  if(name==='ATD') b.onLoad({filter:/NTEDeductionPanel\.tsx$/},async args=>({contents:(await readFile(args.path,'utf8')).replace('useState<NTEContext|null>(null)',`useState<NTEContext|null>(${JSON.stringify({resolutionType:'Salary Deduction',isEmployee:true,nodAcknowledged:true,debt:{authorityStatus:'Awaiting Employee Signature',generatedDocumentPath:'test/atd.pdf',atdVersion:1}})})`),loader:'tsx'}));
  b.onLoad({filter:/services\/supabaseClient.ts$/},()=>({contents:'export const supabase={},boundedAuthRead=fn=>fn(),isTransientNetworkError=()=>false,retryTransientSupabaseRead=fn=>fn();',loader:'ts'}));
 }}]});
 // Load the server render using Node's normal CommonJS and repository dependency resolution.
 const {createRequire}=await import('node:module');const require=createRequire(import.meta.url);
 const Module=require('node:module'),filename=process.cwd()+'/nte-render-check.cjs';
 const mod=new Module(filename);mod.paths=Module._nodeModulePaths(process.cwd());
 let html;try{mod._compile(result.outputFiles[0].text,filename);html=mod.exports.default;}catch(error){console.error(name,error.message.slice(0,300));process.exit(1);}
 assert.match(html,expected,name);
 if(name==='awaiting receipt'||name==='HR follow-up')assert.doesNotMatch(html,/Written explanation due|Submit written explanation/);console.log('PASS render:',name);
}
