// Offline React -> Supabase-shaped binding -> actual migrations in a disposable Postgres.
import { signingSetup } from './signingFixture.mjs';
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import { PDFDocument } from 'pdf-lib';
import assert from 'node:assert/strict';
const bundle = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
 import React from 'react'
 import {createRoot} from 'react-dom/client'
 import Center from './modules/documents/DocumentCenter'
 import {Inbox} from './modules/documents/MyDocuments'
 import DocumentLink from './modules/documents/DocumentLink'
 createRoot(document.querySelector('main')).render(window.inbox?<><DocumentLink/><Inbox search={window.inbox}/></>:<Center/>)
`,
  },
  bundle: true,
  write: false,
  plugins: [
    {
      name: 'test-data',
      setup(b) {
        b.onResolve({ filter: /useAuth$|supabaseClient$/ }, (args) => ({
          path: args.path,
          namespace: 'test',
        }));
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
  await postcss([tailwind({ content: ['modules/documents/*.tsx'] })]).process(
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
  for (const width of [1280, 360]) {
    const { db, rpc, login, hr, worker, board, entity, confirmEmployer, old: service } = await signingSetup();
    await confirmEmployer();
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
      if (name === 'doc_signing' && ['inbox', 'summary'].includes(action)) return { data: [] };
      assert.ok(['document_center', 'doc_handover', 'my_private_documents'].includes(name));
      try {
        return {
          data: name === 'document_center' ? await rpc(action, args) : await service(name, action, args),
        };
      } catch (error) {
        return { error: { message: error.message, code: error.code } };
      }
    });
    async function mount(id, inbox = '') {
      await login(id);
      await page.goto('about:blank');
      await page.setContent('<main style="padding:12px;max-width:1160px;margin:auto"></main>');
      await page.evaluate(
        (id, route) => {
          window.viewer = id;
          window.inbox = route;
        },
        id,
        inbox,
      );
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
        await page.screenshot({
          path: process.env.DRAFT_SHOTS + '/' + name + width + '.png',
          fullPage: true,
        });
    };
    await mount(hr);
    await click('Private templates');
    await wait('Create a reusable template');
    await page.type('[name=title]', 'Sample HR letter');
    await page.select('[name=entity]', entity);
    await page.type('textarea', 'Dear {{name}}, this is your copy from {{employer}}.');
    await click('Save template');
    await wait('Private template saved.');
    await click('+ New document');
    await wait('New document batch');
    const pick = (id) => page.select('[name=document_type]', id);
    await pick('separation');
    await wait('One-click receipt');
    await page.click('[name=extra_otp]');
    await wait('Receipt only · Email OTP required');
    await pick('employment_contract');
    await wait('Agreement · Email OTP required');
    assert.equal(await page.$('[name=extra_otp]'), null);
    await fits('contractPolicy');
    await pick('coe');
    await wait('View and download only');
    assert.equal(await page.$('[name=extra_otp]'), null);
    await pick('memo');
    await wait('One-click receipt');
    await fits('receiptPolicy');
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
            new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, {
              type: 'application/pdf',
            }),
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
    await mount(hr);
    await click('Open batch');
    await click('Service record');
    await wait('Save service record');
    await wait('URGENT HR NOTICE');
    await page.select('[name=outcome]', 'signed');
    await page.evaluate((pdf) => {
      for (const [name, value] of Object.entries({
        occurred: '2025-12-01T10:30',
        received: '2025-12-01T10:31',
        place: 'Room A',
        representative: 'Sample officer',
      }))
        document.querySelector('[name=' + name + ']').value = value;
      const dt = new DataTransfer();
      dt.items.add(
        new File([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], 'evidence.pdf', {
          type: 'application/pdf',
        }),
      );
      document.querySelector('[name=scan]').files = dt.files;
    }, pdf);
    await fits('handover');
    await page.click('form button');
    await wait('Service record saved.');
    await wait('No second signature.');
    await click('View internal scan');
    await wait('Close scan');
    await click('Close scan');
    assert.ok(
      !(await page.evaluate(() =>
        [...document.querySelectorAll('button')].some((b) => /release|send|schedule/i.test(b.innerText)),
      )),
    );
    await click('Back to batch');
    await wait('Signed in person / Held');
    const batch = (await rpc('list')).batches[0].id;
    const item = (await rpc('detail', { batch })).copies.find((c) => c.person === worker);
    await mount(worker, '?');
    await wait('No documents have been released');
    assert.equal(await page.evaluate(() => document.querySelectorAll('a[href="/my-documents"]').length), 0);
    await login(hr);
    const state = await service('doc_handover', 'read', { batch, copy: item.id });
    const previous = state.history[0].id;
    await db.query("insert into private.doc_permits values($1,now()+interval '1 hour')", [previous]);
    await service('doc_handover', 'release', {
      batch,
      copy: item.id,
      rev: item.rev,
      previous,
      confirm: 'RELEASE ONE',
    });
    await mount(worker, '?copy=' + item.id);
    await wait('Your signature confirmed receipt only.');
    await wait('My Documents (');
    await fits('inbox');
    assert.ok(
      !(await page.evaluate(() =>
        /Sample officer|Room A|internal scan|Confirm receipt only/.test(document.body.innerText),
      )),
    );
    const sample = (
      await db.query(
        "insert into private.doc_test_targets values(gen_random_uuid(),$1,$2,now()+interval '1 hour') returning job",
        [board, entity],
      )
    ).rows[0].job;
    await mount(worker, '?sample=' + sample);
    await wait('unavailable for this account');
    await mount(board, '?sample=' + sample);
    await wait('TEST ONLY');
    await fits('sample');
    await page.close();
    await db.close();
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
}
