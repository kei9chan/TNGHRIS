import type {ReviewTimeRow} from './attendanceReadiness';
import type {AttendancePayDecision} from './AttendancePayDecisions';

export function isScheduleReconciliation(issue:string) {
 return /worked and scheduled|scheduled.*reconcil|outside.*schedule/i.test(issue);
}

export function isRestDaySourceIssue(issue:string) {
 return /rest.day work requires approved source request/i.test(issue);
}

export function needsRosterReview(issue:string, day:ReviewTimeRow) {
 return isRestDaySourceIssue(issue) || (isScheduleReconciliation(issue) && day.scheduledMinutes === 0 && day.actualMinutes > 0);
}

export function rosterReviewPath(day:ReviewTimeRow) {
 const query = new URLSearchParams({source:'readiness',employee:day.employeeId,week:day.date});
 return '/payroll/timekeeping?' + query.toString();
}

export function historicalPayDecisions(batches:{payDecisions?:AttendancePayDecision[]}[]) {
 const seen = new Set<string>();
 return batches.flatMap(batch => batch.payDecisions || []).filter(item => {
  if (!item.requestId) return true;
  const key = [item.kind,item.requestId,item.date].join(':');
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
 });
}
