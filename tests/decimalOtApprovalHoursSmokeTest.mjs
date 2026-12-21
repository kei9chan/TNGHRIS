import vm from 'node:vm';
import ts from 'typescript';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const modal = readFileSync('components/payroll/OTRequestModal.tsx', 'utf8');
const service = readFileSync('services/approverConfigService.ts', 'utf8');
const migration = readFileSync('supabase/migrations/20260923034324_persist_decimal_ot_approval_hours.sql', 'utf8');

assert.match(modal, /step="0\.25"/);
assert.match(modal, /inputMode="decimal"/);
// Reopening a saved zero must not replace it with the planned amount.
const init = modal.slice(modal.indexOf('const savedApprovedHours ='), modal.indexOf('setManagerNote(requestToEdit'));
assert.ok(init.includes('setApprovedHours'));
for (const [hours, expected] of [[1.25, '1.25'], [0, '0'], [null, ''], [undefined, '']]) {
  let restored;
  vm.runInNewContext(init, {requestToEdit: {approvedHours: hours}, setApprovedHours: value => { restored = value; }});
  assert.equal(restored, expected);
}
assert.match(modal, /isManagerReviewing && approvedHours === '' && plannedHours > 0/);
const approve = modal.slice(modal.indexOf('const handleApprove ='), modal.indexOf('const handleReject ='));
const js = ts.transpileModule(approve + '\nhandleApprove();', {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
for (const input of ['1.25', '0', '-0.25', '']) {
  const decisions = [];
  let error;
  vm.runInNewContext(js, {approvedHours: input, OTStatus: {Approved: 'Approved'},
    recordDecision: (...args) => decisions.push(args), setError: message => { error = message; }});
  if (input === '' || Number(input) < 0) {
    assert.deepEqual(decisions, []);
    assert.ok(error);
  } else {
    assert.deepEqual(decisions, [['Approved', Number(input)]]);
    assert.equal(error, '');
  }
}
assert.match(service, /process_overtime_request_approval/);
assert.match(service, /p_approved_hours/);
assert.match(migration, /approved_hours = p_approved_hours/);
assert.match(migration, /'approvedHours', p_approved_hours/);

console.log('decimal OT approval hours smoke test passed');
