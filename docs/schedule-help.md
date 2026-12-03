# Schedule and attendance help

Managers and employees can open the existing attendance help menu, now named **Schedule and attendance help**, then choose **Schedule change / replacement off**. Published schedules and approved schedule submission cards also link to the request page at `/payroll/schedule-requests`.

## Requests

- Move a scheduled off: a supervisor approves the event working shift and replacement rest day together, including across two published weeks. No credit is earned by the swap.
- Work a scheduled off: supervisor authorizes the shift; after the event the supervisor confirms actual work and evidence. HR verifies full-day eligibility before awarding a credit.
- Record past rest-day work: preserves the original published rest-day snapshot, records actual hours and evidence, then routes through supervisor confirmation and HR verification.
- Use a replacement off: reserves one verified credit during review. Approval publishes **Compensatory Off** without creating an annual-leave request. A supervisor or HR confirms actual use; cancellation releases the credit. Future cancellation restores the working assignment only when the schedule has not changed. HR must reconcile historical attendance separately when releasing a past unused day.

The current direct supervisor is the operational approver. The existing unit HR-head routing identifies the verifier. Kay retains authorized oversight through the existing unit routing. Nobody can approve their own request or grant their own credit. HR must explicitly confirm a full qualifying day and managerial exemption / contractual eligibility. A role title alone does not grant a credit. Partial days require HR assessment; this release grants full-day credits only. It does not calculate or pay rest-day premiums or automatically activate payroll.

The register shows employee, unit, worked date, replacement date and Available / Pending approval / Scheduled / Taken. The 14-day scheduling target does not forfeit credits. A daily 8 AM Philippine-time job creates deduplicated in-app reminders for unscheduled credits due for scheduling; the existing notification channel preferences remain authoritative.

## Integrity

Requests retain original schedule snapshots and decision history. Frozen weeks, changed presets, conflicting leave / HR statuses, changed schedules, duplicates and stale decision revisions are checked server-side. All affected weeks publish transactionally. The last approved schedule remains effective while requests are pending. A worked compensatory off restores its existing credit through HR / supervisor review and cannot mint another credit.

Cancellation of a future authorized event entitlement does not silently rewrite the event shift: use the existing reviewed schedule revision for that shift. No credit is granted for a cancelled event.

## Validation

`tests/scheduleHelpRollback.sql` exercises real database functions inside a rolled-back transaction. Covers supervisor / HR separation, self and unrelated-user denial, cross-week publication, original historical snapshot preservation, duplicate credits, reservation/release, resubmission, future-work guard, frozen and stale approvals, confirmed use, non-recycling of compensatory days, and reminder deduplication. No test requests, credits or notifications are retained.

`tests/scheduleHelpUiTest.mjs` renders approval and entry controls for employee, supervisor and HR states. Component compilation and the deployment build provide integration checks. An authenticated end-user walkthrough is not claimed by these automated checks.
