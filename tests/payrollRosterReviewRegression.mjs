import assert from 'node:assert/strict';
import {historicalPayDecisions,isScheduleReconciliation,needsRosterReview,rosterReviewPath} from '../modules/payroll/payrollTaskReview.ts';

const day={employeeId:'employee-a',date:'2026-10-16',scheduledMinutes:0,actualMinutes:484};
const rest='Rest-day work requires approved source request';
const mismatch='Worked time outside the reviewed schedule / OT needs reconciliation';
assert.equal(needsRosterReview(rest,day),true);
assert.equal(isScheduleReconciliation(mismatch),true);
assert.equal(needsRosterReview(mismatch,day),true);
assert.equal(needsRosterReview(mismatch,{...day,scheduledMinutes:480}),false);
assert.equal(needsRosterReview('Approved OT times or duration missing',day),false);
assert.equal(rosterReviewPath(day),'/payroll/timekeeping?source=readiness&employee=employee-a&week=2026-10-16');
const request={kind:'leave',requestId:'r1',date:'2026-10-14',status:'Approved'};
const second={...request,requestId:'r2'};
const otherDay={...request,date:'2026-10-15'};
const unlinked={...request,requestId:undefined};
assert.deepEqual(historicalPayDecisions([{payDecisions:[request,second]},{payDecisions:[request,otherDay,unlinked,unlinked]}]),[request,second,otherDay,unlinked,unlinked]);
console.log('Payroll roster review and historical request deduplication passed.');
