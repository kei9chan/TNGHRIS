import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fixture, reviewedCopy } from './signingFixture.mjs';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
const compiled = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
import React from 'react';import {createRoot} from 'react-dom/client';
import Contracts from './pages/employees/Contracts';
import {Inbox} from './modules/documents/MyDocuments';
createRoot(document.querySelector('main')).render(window.inbox?<Inbox search={window.inbox}/>:<Contracts/>)
`,
  },
  bundle: true,
  write: false,
  plugins: [
    {
      name: 'fixture',
      setup(b) {
        b.onResolve(
          {
            filter:
              /useAuth$|supabaseClient$|usePermissions$|react-router-dom$|\.\.\/\.\.\/types$|formatEmployeeName$|components\//,
          },
          (x) => ({ path: x.path, namespace: 'fixture' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `
 export const useAuth=()=>({user:{id:window.actor,roles:[]}});
 export const usePermissions=()=>({can:()=>true});
 export const Role={}, Permission={},EnvelopeEventType={},EnvelopeStatus={},NotificationType={},RoutingStepStatus={};
 export const useSearchParams=()=>[new URLSearchParams("tab=documents")],Link="a";
 export const formatEmployeeName=x=>x;
 export default function Stub(){return null}
 export const supabase={auth:{getSession:async()=>({data:{session:{access_token:'dummy'}}})},from:()=>({select:()=>({order:async()=>({data:[]})})}),rpc:async(n,p)=>({data:await window.invoke(n,p)})}
 `,
        }));
      },
    },
  ],
});
const styles = (
  await postcss([
    tailwind({ content: ['modules/documents/*.tsx', 'pages/employees/Contracts.tsx'] }),
  ]).process('@tailwind base;@tailwind utilities;', { from: undefined })
).css;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  for (const width of [360, 1280]) {
    const f = await fixture('employment_contract');
    const { db, login, worker, hr, board, sign, allow, code, rpc, old } = f;
    const { ev, sample } = f;
    const page = await browser.newPage();
    try {
      await page.setViewport({ width, height: 950 });
      await page.setOfflineMode(true);
      const errors = [],
        requests = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => {
        if (r.url().startsWith('http')) requests.push(r.url());
      });
      await page.exposeFunction('invoke', (name, p) => {
        if (name === 'get_accessible_hris_users') return [];
        if (name === 'document_evidence') return ev(p.action, p.args);
        if (name === 'document_sample') return sample(p.action, p.args);
        if (name === 'doc_signing') return sign(p.action, p.args);
        if (name === 'document_center') return rpc(p.action, p.args);
        return old(name, p.action, p.args);
      });
      await page.exposeFunction('mail', async (body) => {
        if (body.kind === 'document-pdf') return;
        assert.equal(body.kind, 'document-code');
        assert.equal(await sign('challenge', { request: body.request }), worker);
        await code(body.request);
      });
      async function mount(actor, inbox = '') {
        await login(actor);
        await page.goto('about:blank');
        await page.setContent('<main class="p-3"></main>');
        await page.addStyleTag({ content: styles });
        await page.evaluate(
          (actor, inbox) => {
            window.actor = actor;
            window.inbox = inbox;
            window.fetch = async (url, req) => {
              if (url !== '/api/cron/approval-reminders') throw Error('Unexpected URL');
              await window.mail(JSON.parse(req.body));
              return { ok: true };
            };
          },
          actor,
          inbox,
        );
        await page.addScriptTag({ content: compiled.outputFiles[0].text });
      }
      const wait = async (text) => {
        try {
          await page.waitForFunction(
            (t) => document.body.innerText.includes(t) && !document.querySelector('fieldset:disabled'),
            { timeout: 7000 },
            text,
          );
        } catch {
          throw Error(
            text +
              ' missing. ' +
              errors.join(',') +
              (await page.evaluate(() => document.body.innerText.slice(-500))),
          );
        }
      };
      const click = async (name) => {
        await wait(name);
        await page.evaluate((t) => {
          const b = [...document.querySelectorAll('button')].find((x) => x.innerText === t);
          if (!b || b.disabled) throw Error('Inactive ' + t);
          b.click();
        }, name);
      };
      const fit = async (name) => {
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), name + ' overflow');
        if (process.env.DRAFT_SHOTS)
          await page.screenshot({
            path: process.env.DRAFT_SHOTS + '/' + name + width + '.png',
            fullPage: true,
          });
      };
      await mount(hr);
      await wait('Private batches');
      await wait('Contracts & requests');
      await click('Evidence');
      await click('Verify history');
      await wait('History and files verified');
      await fit('evidence');
      await click('Reminders');
      await wait('No pending reminders.');
      await fit('reminder');
      assert.equal(
        await page.evaluate(() =>
          [...document.querySelectorAll('button')].some((b) => /send|schedule/i.test(b.innerText)),
        ),
        false,
      );
      await click('Requests');
      await wait('Document requests');
      await fit('correspondence');
      await click('Batches');
      await click('Open batch');
      await click('Prepare e-signature');
      await wait('Save for review');
      await wait('Agreement · Email OTP required');
      assert.equal(await page.$('input[type=radio]'), null);
      await page.select('select', board);
      await fit('intent');
      await click('Save for review');
      await wait('On hold. Employee access');
      const request = (await sign('overview'))[0].id;
      await mount(board);
      await click('Requests');
      await click('Open request');
      await wait('Approve and keep on hold');
      await page.click('input[type=checkbox]');
      await click('Approve and keep on hold');
      await wait('Reviewed');
      await mount(worker, '?');
      await wait('No documents have been released');
      await login(hr);
      await allow(request);
      await sign('activate', { request, confirm: 'ISSUE ONE' });
      await mount(worker, '?');
      await wait('Your signature requested');
      await mount(worker, '?sign=' + request);
      await wait('Sign electronically');
      await page.type('input[autocomplete=off]', 'Example');
      await page.click('input[type=checkbox]');
      await fit('signer');
      await click('Email verification code');
      await wait('Sign agreement');
      await page.type('input[inputmode=numeric]', '782046');
      await click('Sign agreement');
      await wait('Manila');
      assert.equal((await sign('inbox'))[0].state, 'Signing');
      await mount(hr);
      await click('Reminders');
      await wait('Countersignature requested');
      await fit('previewReminder');
      await click('Evidence');
      await click('Verify history');
      await wait('Signed with email verification');
      await fit('signatureHistory');
      for (const type of ['separation', 'coe']) {
        const { prepare, copy } = await reviewedCopy(f, type);
        const view = type === 'coe';
        const id = await prepare(view ? 'view' : 'receipt', []);
        await login(board);
        await sign('review', { request: id, checked: 'yes' });
        await login(hr);
        await allow(id);
        await sign('activate', { request: id, confirm: 'ISSUE ONE' });
        await mount(hr);
        await click('Requests');
        await wait(view ? 'Available (1)' : 'Awaiting receipt (1)');
        await mount(worker, '?sign=' + id);
        await wait(view ? 'No response required' : 'Confirm receipt only');
        assert.equal(await page.$('input[type=checkbox],input[autocomplete=off],canvas'), null);
        assert.doesNotMatch(
          await page.evaluate(() => document.body.innerText),
          /Email verification code|Sign electronically/,
        );
        await fit(type);
        if (view) {
          assert.ok(await page.$('a[download]'));
          assert.equal((await sign('read', { request: id })).canAct, false);
        } else {
          await click('Confirm receipt only');
          await wait('Download receipt PDF');
          await fit('receiptConfirmed');
          const r = await sign('read', { request: id });
          assert.equal(r.signedByMe, false);
          assert.ok(r.steps[0].acknowledged);
        }
        await login(hr);
        assert.equal((await ev('history', { copy })).valid, true);
      }
      assert.equal(await f.scalar('select count(*) from telegram_private.jobs'), 0);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, []);
      console.log(
        'PASS correspondence, e-sign setup, review, hidden until authorized, OTP, signing and routing',
        width,
      );
    } finally {
      await page.close();
      await db.close();
    }
  }
} finally {
  await browser.close();
}
