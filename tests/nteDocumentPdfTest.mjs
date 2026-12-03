// Isolated browser fixture: no live HRIS session or employee records.
// Setup: npm install --no-save esbuild playwright@1.56.1 && npx playwright install chromium
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const bundle = await build({entryPoints:['services/nteDocumentPdf.ts'],bundle:true,write:false,format:'iife',globalName:'ntePdf',platform:'browser'});
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || undefined,args:['--no-sandbox']});
try {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.setContent(`<style>body{background:#0f172a;margin:0}.nte-document{font:14px/1.6 Arial;color:#1e293b;background:white}.paper{width:816px;background:white;padding:40px;box-sizing:border-box}.paper p{margin:0 0 18px}.signature{width:220px;margin:auto;break-inside:avoid;text-align:center}</style><div style="height:900px">Outside the notice</div><div style="height:200px;overflow:hidden"><div style="width:816px;transform:scale(.42);transform-origin:top left"><div id="notice" class="nte-document"><div class="paper"><h1>NOTICE TO EXPLAIN</h1><p>Recipient: Sample Employee · Reference: NTE-TEST</p>${Array.from({length:75},(_,i)=>`<p>Paragraph ${i+1}: This fixture checks the complete saved notice, including its event details and employee explanation deadline.</p>`).join('')}<div class="signature" data-nte-signature-block><img alt="Signature" style="width:180px;height:50px"/><p>AUTHORIZED SIGNATORY</p></div><p>FINAL NOTICE CONTENT</p></div></div></div></div>`);
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(()=>{const c=document.createElement('canvas');c.width=180;c.height=50;const ctx=c.getContext('2d');ctx.fillStyle='#aa0022';ctx.fillRect(10,10,160,30);document.querySelector('img').src=c.toDataURL();window.scrollTo(0,900);});
  const result = await page.evaluate(async()=>{
    const source=document.querySelector('#notice');
    const before=source.outerHTML;
    const pdf=await ntePdf.buildNteDocumentPdf(source,'NTE-TEST');
    return {bytes:Array.from(new Uint8Array(pdf.output('arraybuffer'))),same:before===source.outerHTML,hosts:document.querySelectorAll('[data-nte-pdf-export]').length,name:ntePdf.ntePdfFilename('NTE/TEST','Sample Employee'),slices:ntePdf.noticePageSlices(250,100,[{top:90,bottom:110},{top:170,bottom:205}])};
  });
  assert.equal(result.same,true,'export does not modify the published viewer');
  assert.equal(result.hosts,0,'export host is cleaned up');
  assert.equal(result.name,'NTE-TEST-Sample-Employee.pdf');
  assert.deepEqual(result.slices,[{y:0,height:90},{y:90,height:80},{y:170,height:80}]);
  const bytes=new Uint8Array(result.bytes);assert.equal(Buffer.from(bytes.slice(0,5)).toString(),'%PDF-');
  const pdf=await PDFDocument.load(bytes);assert.ok(pdf.getPageCount()>=4,'long notice has multiple pages');
  assert.equal(pdf.getTitle(),'NTE-TEST');
  const output=path.join(os.tmpdir(),'nte-document-test.pdf');await writeFile(output,bytes);
  await page.evaluate(()=>{const source=document.createElement('div');source.id='short-notice';source.textContent='NOTICE TO EXPLAIN — short saved notice';document.body.appendChild(source);const button=document.createElement('button');button.textContent='Download fixture PDF';button.onclick=()=>ntePdf.downloadNtePdf(source,'NTE-ONE','Sample Employee');document.body.appendChild(button);});
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download fixture PDF'}).click();
  const download=await downloadPromise;assert.equal(download.suggestedFilename(),'NTE-ONE-Sample-Employee.pdf');
  const downloaded=await readFile(await download.path());assert.equal(downloaded.subarray(0,5).toString(),'%PDF-');assert.equal((await PDFDocument.load(downloaded)).getPageCount(),1);
  const empty=await page.evaluate(async()=>{try{await ntePdf.buildNteDocumentPdf(document.createElement('div'),'Empty');return '';}catch(e){return e.message;}});
  assert.match(empty,/empty/);
  const missing=await page.evaluate(async()=>{document.querySelector('#notice img').src='data:image/png;base64,broken';try{await ntePdf.buildNteDocumentPdf(document.querySelector('#notice'),'Invalid');return '';}catch(e){return e.message;}});
  assert.match(missing,/logo or signature/);
  assert.equal(await page.locator('[data-nte-pdf-export]').count(),0,'failure cleans up');
  const detail=await readFile('pages/feedback/NTEDetail.tsx','utf8');
  assert.match(detail,/Download PDF/);assert.match(detail,/ref=\{nteDocumentRef\}/);assert.doesNotMatch(detail,/anchor\.download.*\.html/);
  console.log(`PASS: actual ${pdf.getPageCount()}-page PDF, mobile/scrolled/clipped preview, original DOM preserved, filename, clean failures, pagination and viewer integration. Fixture: ${output}`);
} finally { await browser.close(); }
