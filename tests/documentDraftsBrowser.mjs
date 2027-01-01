// Offline React -> Supabase-shaped binding -> actual migrations in a disposable Postgres.
import { setup } from './documentFixture.mjs';
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import { PDFDocument } from 'pdf-lib';
import assert from 'node:assert/strict';
const { db, rpc, login, hr, worker, board, entity, confirmEmployer } = await setup();
const bundle = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
 import React from 'react'
 import {createRoot} from 'react-dom/client'
 import Center from './modules/documents/DocumentCenter'
 createRoot(document.querySelector('main')).render(<Center/>)
`,
  },
  bundle: true,
  write: false,
  plugins: [
    {
      name: 'test-data',
      setup(b) {
        b.onResolve({ filter: /useAuth$|supabaseClient$/ }, (args) => ({ path: args.path, namespace: 'test' }));
        b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents: `
 export const useAuth=()=>({user:{id:window.viewer}})
 export const supabase={rpc:(name,p)=>window.invoke(name,p)}
 `,
        }));
      },
    },
  ],
});
const css = (
  await postcss([tailwind({ content: ['modules/documents/DocumentCenter.tsx'] })]).process(
    '@tailwind base; @tailwind utilities;',
    { from: undefined },
  )
).css;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const errors = [],
  requests = [];
const sample = await PDFDocument.create();
sample.addPage();
const pdf = Buffer.from(await sample.save()).toString('base64');
try {
  await confirmEmployer();
  for (const width of [1280, 360]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.setViewport({ width, height: 940 });
    await page.setOfflineMode(true);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) requests.push(req.url());
    });
    page.on('dialog', (d) => d.accept());
    await page.exposeFunction('invoke', async (name, { action, args }) => {
      assert.equal(name, 'document_center');
      try {
        return { data: await rpc(action, args) };
      } catch (error) {
        return { error: { message: error.message, code: error.code } };
      }
    });
    async function mount(id) {
      await login(id);
      await page.goto('about:blank');
      await page.setContent('<main style="padding:12px;max-width:1160px;margin:auto"></main>');
      await page.evaluate((id) => (window.viewer = id), id);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
    }
    const wait = async (text) => {
      try {
        await page.waitForFunction(
          (s) => document.body.innerText.includes(s) && !document.querySelector('fieldset:disabled'),
          {},
          text,
        );
      } catch (e) {
        throw Error(
          'Waiting for ' + text + ' on ' + (await page.evaluate(() => document.body.innerText.slice(0, 640))),
        );
      }
    };
    const click = async (text) => {
      await wait(text);
      await page.evaluate((s) => {
        const b = [...document.querySelectorAll('button')].find((x) => x.innerText === s && !x.disabled);
        if (!b) throw Error('No active ' + s);
        b.click();
      }, text);
    };
    const fits = async (name) => {
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
        name + ' overflow ' + width,
      );
      if (process.env.DRAFT_SHOTS)
        await page.screenshot({ path: process.env.DRAFT_SHOTS + '/' + name + width + '.png', fullPage: true });
    };
    await mount(hr);
    await click('Templates');
    await wait('Create a reusable template');
    await page.type('[name=title]', 'Sample HR letter');
    await page.select('[name=entity]', entity);
    await page.type('textarea', 'Dear {{name}}, this is your copy from {{employer}}.');
    await click('Save template');
    await wait('Private template saved.');
    await click('+ New document');
    await wait('New document batch');
    await page.type('[name=title]', 'Annual policy review');
    await page.select('[name=entity]', entity);
    await page.select('[name=reviewer]', board);
    await click('Create private batch');
    await wait('Add private copies');
    const upload = async (files) =>
      page.evaluate((files) => {
        const dt = new DataTransfer();
        for (const [name, data] of files)
          dt.items.add(
            new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' }),
          );
        const el = document.querySelector('input[type=file]');
        el.files = dt.files;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, files);
    await upload([['S035.pdf', btoa('invalid file')]]);
    await click('Save private drafts (1)');
    await wait('Choose a readable, flattened PDF');
    await click('Add copies');
    await wait('Add private copies');
    await upload([['EXT.pdf', pdf]]);
    await wait('No unique match');
    assert.equal(
      await page.evaluate(
        () =>
          Array.from(document.querySelectorAll('button')).find((b) =>
            b.innerText.includes('Save private drafts'),
          ).disabled,
      ),
      true,
    );
    await upload([
      ['S002.pdf', pdf],
      ['S003.pdf', pdf],
    ]);
    await wait('Save private drafts (2)');
    await fits('upload');
    await click('Save private drafts (2)');
    await wait('Stopped at copy 2');
    await click('Preview as employee');
    await wait('Open full PDF');
    await click('Back to batch');
    await click('Add copies');
    await wait('Add private copies');
    await page.select('[aria-label="Document source"]', 'template');
    await wait('Employer template');
    await page.select('select[aria-label="Document source"]', 'template');
    const tid = (await rpc('list')).templates[0].id;
    await page.select('section label select', tid);
    await page.click('input[type=checkbox]');
    await wait('Save private drafts (1)');
    await click('Save private drafts (1)');
    await wait('One private draft saved.');
    await fits('overview');
    await mount(worker);
    await wait('Access restricted');
    assert.ok(!(await page.evaluate(() => document.body.innerText)).includes('Annual policy review'));
    await mount(board);
    await click('Open batch');
    await wait('Needs review');
    await click('Preview as employee');
    await wait('Dear Example');
    await fits('preview');
    assert.equal(await page.evaluate(() => document.querySelector('input[type=checkbox]').checked), false);
    await page.click('input[type=checkbox]');
    await click('Confirm review and keep on hold');
    await wait('Review recorded.');
    assert.equal(
      await page.evaluate(
        () =>
          document.querySelectorAll('button').length > 0 &&
          !Array.from(document.querySelectorAll('button')).some((b) =>
            /send|publish|release|schedule/i.test(b.textContent),
          ),
      ),
      true,
    );
    await page.close();
    console.log(
      'PASS',
      width,
      'template, batch, PDF matching, partial upload, preview, employee denial, independent review, responsive layout',
    );
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log('PASS no external requests or page errors');
} finally {
  await browser.close();
  await db.close();
}
