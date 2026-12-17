import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const signUp = read('pages/SignUp.tsx');
const card = read('pages/GuestPulse.tsx').split('export default function GuestPulse')[0];
for (const [source, marker, field] of [
  [signUp, 'id="registration-privacy"', 'onClick={handleGoogleSignUp}'],
  [signUp, 'id="registration-privacy"', '<input'],
  [card, 'aria-label="Feedback privacy"', '<input'],
]) {
  assert(source.includes(marker) && source.indexOf(marker) < source.indexOf(field));
}
assert.match(card, /under 18/);
assert.match(card, /Contact details are optional/);
assert.doesNotMatch(card, /(?:gtag|posthog|analytics|dataLayer|console)\s*[.(]/);
assert.doesNotMatch(signUp, /console\.(error|log|warn)\(/);

// Exercise the real timing queue with deterministic sampling and no network.
const sent = [], callbacks = [], api = {};
const javascript = ts.transpileModule(read('services/performanceTelemetry.ts'), {
  compilerOptions: {module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022},
}).outputText;
vm.runInNewContext(javascript, {
  exports:api, URL, window:{location:{hostname:'hris.thenextperience.com'}},
  performance:{now:()=>10}, Math:Object.assign(Object.create(Math), {random:()=>0}),
  setTimeout:fn=>callbacks.push(fn),
  fetch:async (url, opts)=>sent.push([url, JSON.parse(opts.body)]),
});
for (const op of ['guest_pulse_submit','guest_pulse_card','register_user_profile','get_my_hris_bootstrap']) {
  api.recordRequestTiming({url:'https://kpogfmwsxwikfilxhcqh.supabase.co/rest/v1/rpc/'+op+'?note=fixture',body:'fixture'},0,200);
}
callbacks.forEach(fn=>fn());
assert.deepEqual(sent,[['/api/performance',{samples:[{operation:'access_profile',durationMs:10,status:200,sampleRate:0.1}]}]]);
console.log('PASS notices precede inputs, no registration or guest RPC timing, no payload or URL in control sample');
