import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';

const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const day=offset=>new Date(Date.parse(today+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
const person=(id,name,status)=>({id,full_name:name,department:'Operations',employment_status:status});
const ev=(id,who,timeline,due)=>({id,name:'Review '+id,targetEmployeeIds:who,timelineId:timeline,
    createdAt:today,dueDate:due,status:'InProgress',evaluators:[{id:'e',type:'INDIVIDUAL',userId:'r',weight:100}]});
const events=[ev('a',['ana'],'p1',day(-20)),ev('b',['ana'],'p2',day(-1)),ev('c',['bea'],'p2',today),ev('d',['leo'],'p2',today),
    ev('hidden',['viewer','unreleased'],'p1',today)];
const assignments=events.flatMap(e=>e.targetEmployeeIds.map(employeeId=>({evaluationId:e.id,employeeId,evaluatorUserIds:['r'],status:e.id==='a'?'Completed':'Pending',
    completedAt:e.id==='a'?today+'T02:00:00Z':null})));
const database={hris_users:[person('ana','Ana Cruz','Probationary'),person('bea','Bea Lee','Probationary'),person('leo','Leo San','Regular'),person('unreleased','Private Employee','Regular')],
    evaluation_timelines:[{id:'p1',name:'First review',type:'Custom',rollout_date:day(-30)},{id:'p2',name:'Next review',type:'Custom',rollout_date:today}],
    evaluation_submissions:[{id:'s',evaluation_id:'a',subject_employee_id:'ana',rater_id:'r',submitted_at:today+'T02:00:00Z',scores:[{score:4},{score:5}]}]};
const fixture=`export const supabase={from(name){let rows=window.fixture.database[name];const q={select(){return q},order(){return q},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return q;},eq(k,v){rows=rows.filter(r=>r[k]===v);return q;},range(a,b){return Promise.resolve({data:rows.slice(a,b+1)})}};return q;}};`;
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';import ReviewMonitor from './components/evaluation/ReviewMonitor';
const {events,assignments}=window.fixture;for(const e of events){e.createdAt=new Date(e.createdAt);e.dueDate=new Date(e.dueDate);}
createRoot(document.querySelector('main')).render(<BrowserRouter><ReviewMonitor viewer="viewer" assignments={assignments} evaluations={events} canPerform={()=>false} onExtend={()=>window.extended=true} onCompliance={()=>window.compliance=true}/></BrowserRouter>);`},
    bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixtures',setup(b){b.onResolve({filter:/supabaseClient$/},()=>({path:'client',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));}}]});
const styles=readFileSync('components/evaluation/reviewMonitor.css','utf8');
const server=createServer((req,res)=>{if(req.url==='/test.js'){res.setHeader('Content-Type','application/javascript');return res.end(outputFiles[0].contents);}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{font:16px system-ui,sans-serif}'+styles+'</style><main class="ev-workspace"></main><script>window.fixture='+JSON.stringify({events,assignments,database})+'</script><script src="/test.js"></script>');});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
try{
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.ev-person');
 await page.setViewport({width:390,height:844});
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('.ev-tiles')).gridTemplateColumns.split(' ').length===2);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'mobile overflow stays inside the schedule table');
 await page.setViewport({width:1126,height:880});
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('.ev-tiles')).gridTemplateColumns.split(' ').length===4);
 const click=async(selector,label)=>page.$$eval(selector,(els,text)=>{const el=els.find(e=>e.innerText.includes(text));if(!el)throw Error(text);el.click();},label);
 assert.deepEqual(await page.$$eval('.ev-tile strong',els=>els.map(e=>e.innerText)),['3','1','1','1']);
 assert.ok((await page.$eval('table',el=>el.innerText)).includes('90%'));
 await click('.ev-tile','Overdue');await page.waitForFunction(()=>document.querySelectorAll('.ev-person').length===1);
 await click('.ev-pill','Overdue');await click('.ev-detail button','Extend deadline');assert.equal(await page.evaluate(()=>window.extended),true);
 await click('.ev-tile','All evaluations');await click('.ev-tabs button','Regular');
 await page.waitForFunction(()=>document.querySelector('table')?.innerText.includes('Leo San'));assert.ok(!(await page.$eval('table',el=>el.innerText)).includes('Private Employee'));
 await page.type('input[type=search]','no such name');await page.waitForSelector('.ev-empty');
}finally{await browser.close();server.close();}
