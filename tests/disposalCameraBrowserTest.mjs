import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer-core';
import { cameraFixture, id } from './disposalCameraFixture.mjs';
import { randomUUID } from 'node:crypto';
const db = await cameraFixture();
const origin = 'http://127.0.0.1:4188';
const harness = `import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';import {AuthContext} from '/context/AuthContext.tsx';import OperationsStation from '/pages/OperationsStation.tsx';const user={id:document.cookie.split('=')[1],role:'Employee',roles:[]};createRoot(document.getElementById('root')).render(React.createElement(BrowserRouter,null,React.createElement(AuthContext.Provider,{value:{user}},React.createElement(OperationsStation))));`;
const calls = {
  ops_disposal_review_queue: ['p_unit', 'p_test', 'p_before', 'p_id'],
  ops_disposal_workspace: ['p_unit', 'p_day', 'p_test'],
  ops_disposal_run: ['p_id', 'p_unit', 'p_action', 'p_op', 'p'],
  ops_disposal_review: ['p_unit', 'p_exit', 'p_action', 'p_op', 'p'],
  ops_disposal_setup: ['p_unit', 'p_exit', 'p_action', 'p'],
  ops_disposal_log: ['p_unit', 'p_day'],
  ops_disposal_record: [
    'p_id',
    'p_unit',
    'p_station',
    'p_found',
    'p_item',
    'p_secured_by',
    'p_photo'
  ],
  ops_disposal_witness: ['p_id'],
  ops_disposal_photo: ['p_id']
};
let serial = Promise.resolve();
const server = await createServer({
  configFile: false,
  plugins: [
    react(),
    {
      name: 'disposal-check-browser',
      resolveId(s) {
        if (s === '/__entry.tsx') return '\0disposal-entry.tsx';
      },
      load(s) {
        if (s === '\0disposal-entry.tsx') return harness;
      },
      configureServer(s) {
        s.middlewares.use(async (req, res, next) => {
          if (req.url.startsWith('/operations')) {
            res.setHeader('Content-Type', 'text/html');
            res.end(
              await s.transformIndexHtml(
                req.url,
                '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/__test.css"></head><body><div id="root"></div><script type="module" src="/__entry.tsx"></script></body></html>'
              )
            );
            return;
          }
          if (req.url === '/__test.css') {
            res.setHeader('Content-Type', 'text/css');
            res.end(
              process.env.CCTV_TEST_CSS
                ? fs.readFileSync(process.env.CCTV_TEST_CSS)
                : '*,*:before,*:after{box-sizing:border-box}body{margin:0;font-family:system-ui}input,select,textarea,img{max-width:100%}'
            );
            return;
          }
          if (!req.url.startsWith('/rest/v1/rpc/')) return next();
          const name = req.url.split('/').pop().split('?')[0];
          const actor = req.headers.cookie?.split('=')[1];
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const args = JSON.parse(Buffer.concat(chunks).toString() || '{}');
          res.setHeader('Content-Type', 'application/json');
          serial = serial.then(async () => {
            try {
              await db.query("select set_config('test.actor',$1,false)", [actor]);
              const family = calls[name];
              let result;
              if (family)
                result = (
                  await db.query(
                    'select public.' +
                      name +
                      '(' +
                      family.map((_, i) => '$' + (i + 1)).join(',') +
                      ') as r',
                    family.map((k) => args[k])
                  )
                ).rows[0].r;
              else if (name === 'ops_workspace_overview' || name === 'ops_workspace')
                result = {
                  actor,
                  units:
                    actor === id(14)
                      ? [{ id: id(2), name: 'Unit B' }]
                      : [{ id: id(1), name: 'The Fun Roof' }],
                  assignments: [],
                  templates: [],
                  permissions: [],
                  people: []
                };
              else if (name === 'inactive_business_unit_ids') result = [];
              else if (name === 'inventory_recon_access') result = { units: [] };
              else throw Error(name);
              res.end(JSON.stringify(result));
            } catch (e) {
              res.statusCode = 400;
              res.end(JSON.stringify({ message: e.message }));
            }
          });
        });
      }
    }
  ],
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(origin),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('test')
  },
  server: { host: '127.0.0.1', port: 4188, strictPort: true }
});
await server.listen();
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM_PATH || '/tmp/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  headless: true
});
const errors = [];
async function open(n, width) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width, height: 850 });
  page.on('pageerror', (e) => errors.push(e.message));
  await context.setCookie({ name: 'actor', value: id(n), domain: '127.0.0.1', path: '/' });
  await page.goto(origin + '/operations?view=Disposal%20Check&unit=' + (n === 14 ? id(2) : id(1)), {
    waitUntil: 'domcontentloaded'
  });
  return page;
}
async function clickText(page, selector, text) {
  await page.waitForFunction(
    (s, t) =>
      Array.from(document.querySelectorAll(s)).some(
        (e) => e.textContent.trim() === t && !e.disabled
      ),
    {},
    selector,
    text
  );
  await page.evaluate(
    (s, t) =>
      Array.from(document.querySelectorAll(s))
        .find((e) => e.textContent.trim() === t && !e.disabled)
        .click(),
    selector,
    text
  );
}
async function waitText(page, text) {
  await page.waitForFunction((t) => document.body.innerText.includes(t), {}, text);
}
try {
  const staff = await open(13, 390);
  await waitText(staff, 'How many trash bags are going out?');
  assert.ok(await staff.$eval('button[aria-label="Decrease bag count"]', (e) => e.disabled));
  assert.equal(
    await staff.evaluate(
      () =>
        [...document.querySelectorAll('button[aria-pressed=true]')].filter((b) =>
          ['1', '2', '3', '4', '5', 'Other'].includes(b.textContent)
        ).length
    ),
    0
  );
  const toggle = async (p) => {
    await p.evaluate(() =>
      [...document.querySelectorAll('label')]
        .find((e) => e.textContent.includes('Test workspace ·'))
        .querySelector('input')
        .click()
    );
    await waitText(p, 'TEST EVENTS AND RUNS');
    await waitText(p, 'Log a disposal run');
  };
  await toggle(staff);
  await clickText(staff, 'button', '3');
  await clickText(staff, 'button', 'Prepare run for later');
  await waitText(staff, 'Bag 1 of 3 shown to CCTV');
  await staff.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(
      (x) => x.textContent === 'Bag 1 of 3 shown to CCTV'
    );
    b.click();
    b.click();
  });
  await waitText(staff, '1 of 3 bags shown');
  await staff.reload({ waitUntil: 'domcontentloaded' });
  await waitText(staff, 'How many trash bags are going out?');
  await toggle(staff);
  await waitText(staff, 'Bag 2 of 3 shown to CCTV');
  await clickText(staff, 'button', 'Correct declared count');
  await clickText(staff, 'article button', 'Other');
  await staff.$eval('article input[aria-label="Custom bag count"]', (e) => e.select());
  await staff.type('article input[aria-label="Custom bag count"]', '9');
  await staff.type('article input[maxlength="500"]', 'Checking custom count');
  await clickText(staff, 'button', 'Save corrected count');
  await waitText(staff, 'Bag 2 of 9 shown to CCTV');
  await clickText(staff, 'button', 'Correct declared count');
  await clickText(staff, 'article button', '3');
  await staff.type('article input[maxlength="500"]', 'Three leaving');
  await clickText(staff, 'button', 'Save corrected count');
  await waitText(staff, 'Bag 2 of 3 shown to CCTV');
  await clickText(staff, 'article button', 'Taking bags out now');
  await waitText(staff, 'Run in progress');
  await new Promise((r) => setTimeout(r, 1000));
  await clickText(staff, 'button', 'Bag 2 of 3 shown to CCTV');
  await waitText(staff, '2 of 3 bags shown');
  await clickText(staff, 'button', 'Flag this bag');
  await staff.type('input[placeholder^="Unsafe"]', 'Broken glass');
  await clickText(staff, 'button', 'Save bag flag');
  await waitText(staff, 'Submit disposal run');
  await staff.click('article input[value=clear]');
  await clickText(staff, 'button', 'Submit disposal run');
  await waitText(staff, 'Submitted run');
  await waitText(staff, '1 flagged');
  const mgr = await open(11, 1280);
  await waitText(mgr, 'CCTV setup');
  await clickText(mgr, 'button', 'CCTV setup');
  await waitText(mgr, 'Awaiting branch connection');
  await mgr.goto(origin + '/operations?view=Disposal%20Check&unit=' + id(1) + '&panel=cctv-setup');
  await waitText(mgr, 'Outbound event address');
  assert.equal(await mgr.$eval('input[readonly]', (e) => e.value), origin + '/api/disposal-camera');
  assert.ok(await mgr.$('a[download][href="/disposal-connector/connector.py"]'));
  await clickText(mgr, 'button', 'Issue branch key');
  await waitText(mgr, 'Branch key · copy once');
  const key = await mgr.$eval('input[value^=dc1_]', (e) => e.value);
  assert.ok(key);
  await clickText(mgr, 'button', 'Hide key');
  const run = (await db.query('select * from disposal.checks where stream=$1', ['test'])).rows[0];
  const base = Date.now() - 20 * 60000;
  const at = (n) => new Date(n).toISOString();
  await db.query(
    'update disposal.checks set checked_at=$2,actual_at=$2,finished_at=$3 where id=$1',
    [run.id, at(base), at(base + 1000)]
  );
  const camera = async (kind, a, b, count, quality = 'clear') =>
    (
      await db.query('select public.disposal_camera_ingest($1,$2) v', [
        key,
        {
          action: 'event',
          event_id: randomUUID(),
          unit_id: id(1),
          exit_id: run.exit_id,
          camera: run.camera,
          generation: run.generation,
          stream: 'test',
          model: '0'.repeat(64),
          kind,
          captured: at(a),
          until: at(b),
          count,
          quality
        }
      ])
    ).rows[0].v;
  for (let a = base - 300000; a < base + 301000; a += 180000)
    await camera('coverage', a, Math.min(a + 180000, base + 301000), null);
  await camera('crossing', base, base, 3);
  await camera('crossing', base - 700000, base - 700000, 1);
  await clickText(mgr, 'button', 'Disposal runs');
  await toggle(mgr);
  await waitText(mgr, 'Matched');
  await waitText(mgr, 'Broken glass');
  assert.ok(
    !(await mgr.evaluate(() => document.body.innerText)).includes('Opening verified on CCTV')
  );
  await mgr.evaluate(() =>
    [...document.querySelectorAll('article li button')]
      .find((e) => e.textContent === 'Review bag opening')
      .click()
  );
  await mgr.type('article li textarea', 'Checked the bag opening in playback');
  await clickText(mgr, 'button', 'Save review');
  await waitText(mgr, 'Opening verified on CCTV');
  await clickText(mgr, 'button', 'Run exceptions');
  await waitText(mgr, 'Open count discrepancies');
  await waitText(mgr, 'Broken glass');
  await waitText(mgr, 'Matched');
  await clickText(mgr, 'button', 'Unlogged disposals');
  await waitText(mgr, 'Unlogged disposal · Trash exit');
  await clickText(mgr, 'button', 'Review count or link');
  await waitText(mgr, 'Verified number leaving');
  await mgr.select('select[aria-label="Review decision"]', 'link');
  await waitText(mgr, 'Run date in Manila');
  await mgr.waitForFunction(() =>
    [...document.querySelectorAll('fieldset select option')].some((o) =>
      o.textContent.includes('3 bags')
    )
  );
  await mgr.select('select[aria-label="Review decision"]', 'correct_count');
  await mgr.type('fieldset textarea', 'Checked outward footage and original count');
  await clickText(mgr, 'button', 'Save review');
  await waitText(mgr, 'Reviewer result · 1 bag');
  const off = await open(14, 390);
  await waitText(off, 'How many trash bags are going out?');
  await clickText(off, 'button', 'Other');
  await off.type('input[aria-label="Custom bag count"]', '8');
  await off.click('button[aria-label="Decrease bag count"]');
  await off.click('button[aria-label="Increase bag count"]');
  await off.click('input[value=clear]');
  await clickText(off, 'button', 'Record bag check');
  await waitText(off, 'CCTV disabled');
  await waitText(off, 'Awaiting witness');
  assert.equal(await off.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log(
    'Passed mobile and manager screens using database RPCs: custom/preset counts, resume, rapid taps, corrections, flagged bag, matched count, individual opening review, unlogged queue, pairing and disabled exits.'
  );
} catch (e) {
  console.error(errors);
  for (const p of await browser.pages())
    console.error(
      (await p.evaluate(() => document.body.innerText))
        .replace(/dc1_[a-f0-9]+/g, '[key]')
        .slice(-1500)
    );
  throw e;
} finally {
  await browser.close();
  await server.close();
  await db.close();
}
