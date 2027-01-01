// No external requests or live credentials.
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const bundle = await build({
  stdin: {
    contents: `import React from 'react';
 import {createRoot} from 'react-dom/client';
 import Registry from './components/employees/EmployerRegistry';
 createRoot(document.querySelector('main')).render(<Registry/>);`,
    loader: 'tsx',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  plugins: [
    {
      name: 'fake',
      setup(b) {
        b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: 'fake', namespace: 'fixture' }));
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `
   const p={id:'one',name:'Example employee',unit:'Example branch',unit_id:'branch',mapped:'company',status:'Active',state:'Review',rev:1};
   const registry={people:[p],companies:[{id:'company',name:'Example Company'}],board:true,viewer:'two',
    units:[{id:'branch',name:'Example branch',entity:'company'}],sites:[],authorities:[]};
   export const supabase={rpc:async(_, {action,args})=>{
    if(action==='history')return {data:[]};
    if(action==='confirm'){
     if(args.entity!=='company'||args.person!=='one'||args.rev!==1||!args.evidence)throw Error();
     p.state='Confirmed';p.employer='company';
    }
    return {data:structuredClone(registry)};
   }};
  `,
        }));
      },
    },
  ],
});
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
try {
  for (const width of [360, 1280]) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 800 });
    await page.setOfflineMode(true);
    page.on('dialog', (d) => d.accept());
    await page.setContent('<main style="padding:16px"></main>');
    const css = await postcss([tailwind({ content: ['components/employees/EmployerRegistry.tsx'] })]).process(
      '@tailwind base; @tailwind utilities;',
      { from: undefined },
    );
    await page.addStyleTag({ content: css.css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const wait = (label) =>
      page.waitForFunction((l) => document.body.innerText.includes(l), { timeout: 4000 }, label);
    const click = async (label) => {
      await wait(label);
      await page.evaluate(
        (l) =>
          Array.from(document.querySelectorAll('button'))
            .find((b) => b.innerText.includes(l))
            .click(),
        label,
      );
    };
    const fits = async () => assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await click('Open registry');
    await click('Example employee');
    await click('Confirm employer');
    await page.type('[name=evidence]', 'Fixture reference');
    await page.click('[type=checkbox]');
    await fits();
    await click('Save entry');
    await wait('Legal employer · Example Company');
    await click('Units & sites');
    await wait('Sites ·');
    await fits();
    await click('Signing authority');
    await wait('No active authority recorded');
    await fits();
    await page.close();
  }
  console.log('Registry mobile and desktop review passed');
} finally {
  await browser.close();
}
