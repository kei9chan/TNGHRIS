import assert from 'node:assert/strict';
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const ownId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const fixtures = {
  useAuth: 'export const useAuth = () => ({user: window.viewer})',
  usePermissions: "export const usePermissions = () => ({getIrAccess: () => ({canView:true,scope:'global'}), can: () => false})",
  userService: 'export const fetchBusinessUnits = async () => []',
  disciplineService: 'export const fetchCodeOfDiscipline = async () => ({entries:[]})',
  caseQuestions: 'export const CaseQuestions = () => null',
  Gate: 'export const GateMessage = () => null; export const useAcknowledgmentGate = () => ({})',
  ApprovalNavigation: 'export const ApprovalDialogNavigation = () => null',
  supabaseClient: `
    export const supabase = {
      auth: {getUser: async () => ({data:{user:{id:window.viewer.authUserId,app_metadata:{filed_incident_oversight:window.designated}}}})},
      rpc: async () => ({data:[]}),
      from(table) {
        let rows = table === 'incident_reports' ? window.rows : [];
        return {
          select(){return this}, order(){return this},
          or(predicate){
            if(predicate !== 'reported_by.eq.' + window.viewer.id + ',involved_employee_ids.cs.{' + window.viewer.id + '}') throw Error('Invalid personal query');
            rows = rows.filter(r => r.reported_by === window.viewer.id || r.involved_employee_ids.includes(window.viewer.id));
            return this;
          },
          in(){return {data:[]}},
          range(start,end){return {count:rows.length,data:rows.slice(start,end+1)}}
        }
      }
    };
  `,
};
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
    import Filed from './pages/feedback/MyIncidentReports';
    const root=createRoot(document.querySelector('main'));window.draw=()=>root.render(<Filed/>);`, loader:'tsx', resolveDir:process.cwd() },
  bundle:true, write:false, jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'scoped-test-fixtures',setup(builder){
    builder.onResolve({filter:/\/(useAuth|usePermissions|supabaseClient|userService|disciplineService|caseQuestions|Gate|ApprovalNavigation)$/},args=>({path:args.path.split('/').pop(),namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path]}));
  }}],
});
const browser = await puppeteer.launch({headless:true,executablePath:await chromium.executablePath(),args:chromium.args});
try {
  for (const [id,designated,role] of [[ownId,true,'Board of Director'],[otherId,true,'Board of Director'],[ownId,false,'Board of Director'],[ownId,false,'Employee']]) {
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<main></main>');
    await page.evaluate(({id,ownId,designated,role})=>{
      window.viewer={id,authUserId:id,role,roles:[role]};window.designated=designated;
      window.rows=Array.from({length:27},(_,i)=>({
        id:'fixture-'+i,case_number:i+1,date_time:'2026-12-08T00:00:00Z',category:'Category '+i,
        description:'Incident details '+i,status:'Submitted',reported_by:i===0?ownId:'another-reporter',
        involved_employee_ids:i===1?[ownId]:[],business_unit_name:i<10?'Venue A':'Venue B',
      }));
    },{id,ownId,designated,role});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.evaluate(()=>window.draw());
    await page.waitForSelector('tbody tr td button');
    assert.equal(await page.$$eval('tbody tr',rows=>rows.length),designated?25:2);
    if(designated){
      await page.locator('button::-p-text(Next)').click();
      await page.waitForFunction(()=>document.body.innerText.includes('26–27 of 27'));
      await page.click('tbody tr td button');
      await page.waitForFunction(()=>document.querySelector('[role="dialog"]')?.innerText.includes('Incident details 25'));
      assert.equal(await page.$$eval('[role="dialog"] button',buttons=>buttons.some(b=>/Edit report|Return for Revision|Reject Report/i.test(b.textContent))),false);
    }
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log('Passed both oversight accounts, pagination, third-party detail, and personal lists for other accounts.');
} finally {await browser.close()}
