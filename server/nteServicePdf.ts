import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

// Vercel bundles the handler in a different location from the packaged runtime assets.
const modules = join(process.cwd(), 'node_modules');
let chromePath: Promise<string> | undefined;
function bundledChrome() {
  chromePath ??= chromium.executablePath(join(modules, '@sparticuz/chromium/bin')).catch(error => {
    chromePath = undefined;
    throw error;
  });
  return chromePath;
}

// Use the saved document HTML, including its embedded signatures, rather than
// regenerating a notice from today's template or employee data. No network or
// document scripts are allowed while rendering confidential content.
export async function renderServedNtePdf(html:string, executablePath?:string):Promise<Uint8Array> {
  if(!html?.trim()||html.length>12*1024*1024)throw Error('pdf_invalid');
  // Match the existing NTE viewer's cleanup of duplicated approver labels.
  html=html.replace(/(\(([^()<>]+)\))\s*\1/gi,'$1');
  let browser;
  let stage = 'stylesheet';
  try {
    const preflight = await readFile(join(modules, 'tailwindcss/lib/css/preflight.css'), 'utf8');
    const css=(await postcss([tailwindcss({content:[{raw:html,extension:'html'}],corePlugins:{preflight:false}})]).process(preflight+'\n@tailwind base;@tailwind components;@tailwind utilities;',{from:undefined})).css;
    stage = 'browser';
    browser=await puppeteer.launch({args:chromium.args,executablePath:executablePath||await bundledChrome(),headless:true});
    stage = 'document';
    const page=await browser.newPage();
    await page.setViewport({width:816,height:1056,deviceScaleFactor:1});
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request',request=>{if(request.url().startsWith('data:'))void request.continue();else void request.abort();});
    await page.setContent(`<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"></head><body><div class="nte-document">${html}</div></body></html>`,{waitUntil:'domcontentloaded',timeout:15000});
    await page.evaluate(`(() => {
      document.querySelectorAll('script,iframe,object,embed,link,form,input,button,textarea,select,base,meta[http-equiv="refresh"]').forEach(x=>x.remove());
      document.querySelectorAll('*').forEach(el=>{for(const a of [...el.attributes])if(a.name.toLowerCase().startsWith('on'))el.removeAttribute(a.name);});
    })()`);
    if(await page.evaluate(String.raw`[...document.images].some(img=>!/^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(img.src))`))throw Error('pdf_external_image');
    await page.addStyleTag({content:css+`
      html,body{margin:0;background:#fff!important;color:#1e293b!important;font-family:Arial,sans-serif;font-size:14px;}
      .nte-document{width:816px;max-width:100%;margin:0 auto;overflow-wrap:anywhere;}
      .nte-document>div{max-width:100%!important;box-shadow:none!important;overflow:visible!important;}
      .nte-document img{max-width:100%;}
      .nte-document [data-nte-signature-block],.nte-document div:has(>img[alt="Signature"]){width:min(220px,100%)!important;margin:24px auto 0!important;text-align:center!important;break-inside:avoid!important;page-break-inside:avoid!important;}
      .nte-document img[alt="Signature"]{display:block!important;width:auto!important;height:auto!important;max-width:180px!important;max-height:64px!important;object-fit:contain!important;object-position:center!important;margin:0 auto 6px!important;clip-path:none!important;}
      .nte-document [data-nte-signature-block]>div:first-child{height:72px!important;display:flex!important;align-items:flex-end!important;justify-content:center!important;overflow:visible!important;}
      @media print{html{-webkit-print-color-adjust:exact;print-color-adjust:exact;}.nte-document>div{min-height:0!important;display:block!important;}tr,img{break-inside:avoid;}p{orphans:3;widows:3;}a{color:inherit;}}
    `});
    stage = 'images';
    await page.evaluate(`(async () => { await document.fonts.ready; await Promise.all([...document.images].map(img=>img.decode())); })()`);
    stage = 'print';
    const pdf=await page.pdf({format:'Letter',printBackground:true,preferCSSPageSize:false,margin:{top:'8mm',right:'0',bottom:'8mm',left:'0'},timeout:20000});
    return pdf;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'pdf_external_image' || message === 'pdf_invalid') throw error;
    // Only record runtime diagnostics. A document error can contain private notice text.
    const reason = message.match(/error while loading shared libraries: [\w.-]+|failed to launch|ENOENT|input directory.*does not exist|timeout|target closed|cannot find module|decoding failed|__name is not defined/i)?.[0];
    console.error('NTE PDF rendering failed', {stage, reason: reason || 'render_error', code:(error as NodeJS.ErrnoException)?.code});
    throw Error('pdf_render_' + stage);
  }
  finally{await browser?.close();}
}
