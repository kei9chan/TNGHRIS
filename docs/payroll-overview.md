# Payroll overview pilot

Payroll opens a read-only overview for eligible staff in the configured pilot.
Dashboard view permission and existing payroll duties still apply. Opening a
different business unit uses the existing Run Payroll screen. Existing bookmarks
and payroll operations remain in place.

## Baseline and verification

Run these scripts from the repository root with Node 24 and the project dependencies.
The tests use local fixtures. No production credentials are needed.

```sh
set -e
for test in payrollHrReadiness payrollHrOverviewSql payrollOverview payrollOverviewGuards payrollHome payrollHandoverQueue payrollNavigationRender payrollRateCutoff payPackageReadiness payrollCalculationComparison payrollCalculationUi payrollCompleteJourney payrollApprovalHandover payrollApprovalHandoverUi payrollScenarioAccess payrollCompletionUi payrollActionFeedback payrollPreparationSnapshot payrollFinanceDefaults payrollOptionalFinance
do
  node "tests/${test}Test.mjs"
done
```

The comparison suite runs two consecutive cutoffs through the dated gross and
net engines. Check that amounts and approval statuses match the baseline.
The handover and guard suites cover HR validation, endorsement, HR Manager
authorization, Finance authorization and two different board signers, retries,
changed inputs, restricted employees and test release denial.

For a browser check use controlled fixtures. Review both configured cutoff types,
an unsent handoff, a saved gross draft, a pending approval and a returned version.
Switch units during a slow request, then revoke access in the fixture and refresh.
Check the employee menu and an account with several duties. Check that only reads
occur while browsing. The overview must never submit, approve, pay, release a
payslip, change processing mode or send a reminder. An unavailable check must
remain visibly unavailable. Compare the selected unit and dates on entry to the
existing workspace before taking any action.

## Fallback

Choose **Use classic Payroll** to restore the previous default in this browser
for this user. Select **Overview** in the Payroll subnavigation to return.
Direct routes include /payroll/access, /payroll/run, /payroll/ready and
/payroll/approvals. The existing selections and saved versions remain available.

To turn off the pilot for everyone set PAYROLL_OVERVIEW_UNITS in constants.ts
to an empty array and redeploy, or restore the preceding deployment. Reload
open tabs after rollback. This only changes navigation and visibility. It
does not reverse any business operation. Keep the old routes available during
the pilot. Review discrepancies before widening the pilot to another unit.

## HR readiness pilot

Apply the read-only payroll_hr_overview migration before enabling the HR panel.
The reader checks the configured release date, the pilot scope and timekeeping
permission. It projects the same preview as Run Payroll. It does not persist
a second decision about readiness. The original attendance review page alone
handles the handoff and rechecks permission and the source at submission.

The eight checks describe employees returned by the attendance preview. They
do not certify that everyone has been added to the roster. Base-pay counts
use the first employee-day, as in Run Payroll. The separate full-cutoff review
uses the selected unit's approved packages and flags uncovered dates, rate
conflicts and unclassified benefits. Review the effective dates of new hires
against the actual start of employment. For deductions, only scheduled records
for the selected payday and employees are checked. The Finance preflight and
final calculation remain authoritative. No new pay or loan access is granted.

Test changing units and cutoffs mid-request, returning after a correction,
and a restricted account. Test the dated employee links and ensure they never
submit a change automatically. Confirm that Finance and board duties still open
their original queues and that restricted checks never appear as completed.


## Finance inbox pilot

Use **Payroll → Overview → Finance** for a configured unit. The inbox reads
the same submitted attendance and saved payroll versions as Run Payroll.
It shows the delivery time in Manila, distinguishes gross from net and links
the issue to the reviewer. If a check fails or a version is stale, refresh
before relying on any amount. Selecting a business unit outside the pilot
continues to open classic Payroll.

Open the draft from the inbox to check the selected unit, cutoff, release date
and HR handoff. Recheck after a correction. Gross and net still use the original
calculation operations. A historical exception on a superseded gross snapshot
cannot establish whether its replacement is valid. Rebuild the draft from current
approved sources before considering it for submission.

Review submission displays the saved net version and the next recipient.
Cancel returns to the draft. Only the separate send action calls the existing
handoff. Finance staff submit for HR validation. Other authorized preparers
request Finance submission. Processing mode, access, six approval steps,
payment confirmation and employee payslip release continue to use the
existing controls. No schema change is needed for this view.

Run `node tests/payrollFinancePilotTest.mjs` alongside the baseline tests.
With isolated data, also test the receipt hold, a late response after access
changes, open and cancel, a second click, a replaced draft, an existing
submission, processing off, and both recipient paths. Recheck the classic
workspace and approval queues. Never exercise a real send to test the pilot.

## Phase 4 — Approval tracking

The Gootopia MOA overview shows a read-only tracker for regular payroll.
A reviewer can open a specific version from Dashboard Action Items, inspect its
submission and six decisions in Manila time, switch revisions and open the
existing review page. The existing actions still enforce approval order and
authority. The Approve button explicitly submits its existing form. Return
remains a separate action with a required reason. The tracker has no submit, approve, return, payment or release RPC.
Special runs and classic navigation keep the original screens.

The new get_payroll_review_tracker reader requires scoped salary access and,
for a version, the existing approval reader's per-employee check. Staffing
counts are configuration hints. Hidden directory names stay hidden in the
candidate list. Only the original approval state can say the viewer can act.
Processing mode, live window and current step are checked separately. Without
a submitted version the tracker only shows coverage. An inaccessible requested
version must never silently open a different submission.

Reminders are optional and local to one browser and account. Only a timestamp
is stored against a version and step. When due, the dashboard rechecks its
queue before showing a reminder. There are no new background sends or team
messages. An expired step will no longer match the active queue.

Run both payrollApprovalTracking test files and the full suite. Check multiple
versions, role loss, disabled processing, two distinct BOD signatures, malformed
and late reads, and a returned reason. Exercise writes only on isolated fixtures.
For rollback, choose Classic or remove the unit from PAYROLL_OVERVIEW_UNITS.
Reverting the UI leaves a read-only RPC with no workflow dependencies.

## Phase 5 — Board review

In the Gootopia MOA pilot, Dashboard Action Items and Payroll → Overview →
BOD identify pending regular versions by unit, cutoff, stage, mode, version,
headcount and net pay. The board request opens an exact saved submission.
The read-only summary uses the existing tracker. Employee rows are only read
for detailed review. No new grant, RPC, calculation or payment path is added.

The comparison uses the same half-month one month earlier, including across
year boundaries. Require one visible, current, six-step approved regular
version for that exact unit, period and mode. Recheck its details and totals.
If the baseline is missing, ambiguous or unavailable, omit the comparison.
Drivers are the change in saved gross line groups, remaining gross adjustments
and the negative of the change in employee deductions, all in centavos.
Only show a bridge that reconciles to the net change.

Review prompts cover roster changes, nonpositive pay, deferred deductions and
employee net changes of at least 20% from a positive prior net. These are
informational. They never change totals or eligibility. The breakdown remains
in page memory. No amounts, employee names or decision notes go into URLs,
storage or reminders.

The board view requires BOD membership, scoped access and a pending step 5
or 6. Confirm a single version or return it with a reason. Before calling the
existing decision handler, re-read the saved submission, status, decisions,
scope, access and active tracker. An interrupted or changed read stops that
confirmation. The server still checks the expected step and actor under lock.
Approval never transfers money. Final live approval can prepare private
payslips. Employee access follows the existing portal rules below.

Run the payrollBoardReview and payrollBoardRead suites with all existing
tests. Exercise rapid repeated clicks, prior data denial, role loss, the
second signer, reason validation and classic fallback with isolated fixtures.
To roll back, revert the Phase 5 UI changes. Classic approvals remain available
without the board parameter. No data migration is required.

## Phase 6 — Finance reconciliation

In Payroll → Overview → Finance, select an approved regular Gootopia MOA
version and choose Review reconciliation. Payments & Reports also links
to the same version. All other units retain the existing payment screen.
The classic forms have explicit submit buttons, separate references for
batch, attempt and completion, and a guard against concurrent submissions.

The additive get_payroll_closeout reader checks the unique pilot unit,
payroll view and current employee salary access via the existing workspace,
and all six approvals. It returns no bank coordinates or full source snapshots.
The client checks every attempt against its employee and checks the totals
in centavos before offering actions. Unmatched employees appear first.
Approved net equals confirmed plus reserved pending plus unreserved.
Outstanding includes pending. Never pay a pending amount a second time.

1. Open a batch and prepare a pending attempt using a unique reference.
2. Use the existing bank process. Check its actual evidence before recording
   an outcome. For a failed, cancelled or fully returned payment, link any
   replacement to the original attempt. Resolve partial returns with Finance.
3. Complete reconciliation only after every employee matches. First completion
   records a receipt and eligible loan postings. A subsequent return can reopen
   a balance and reverse a posting. Reconciliation after a successful reissue
   retains the receipt and restores eligible reversals once.
4. Check My Payslips visibility independently. The existing portal rule checks
   the linked disbursement, payday in Manila or confirmed employee payment.
   This screen neither issues nor publishes payslips. Use Payments & Reports
   for existing exports, setup and unused batch closure.

The pilot confirms one action at a time and re-reads the same version before
using existing Finance operations. Refresh after an uncertain result and check
the evidence before retrying. Test and stopped modes are read-only here.
No new payment authority, calculation, transfer or approval step is introduced.

Run payrollCloseoutTest and payrollCloseoutDatabaseTest with the full local
suite. They use simulated calls or isolated PostgreSQL with fixture identities,
portal visibility and receipts. Exercise browser navigation, stale permissions,
timeouts, double clicks and classic forms on fixtures only. Roll back the UI
by reverting the Phase 6 changes while retaining the applied additive migration.
Classic Payments & Reports works without the closeout query parameter.

## Phase 7 — Two-cutoff pilot checks

Use Payroll → Overview → Pilot checks for the Gootopia MOA pilot. The selected
pay date determines the contribution month. Both configured cutoffs appear
together. The panel only loads on request. HR, Finance and board views retain
their existing tasks. Time-only access does not grant access to pilot checks.

The read-only get_payroll_pilot_progress function uses the existing calendar,
time and compensation permissions, per-version employee checks, comparison
rules and proposal validation. It returns statuses and counts. It never returns
employee rows, names, payment details, amounts, references or approval notes.
If the unit, permissions, calendar, mode or comparison evidence cannot be
verified, refresh before making decisions. No failed read counts as success.

- Compare the latest submitted regular test version for each cutoff. A
  returned or changed version cannot inherit an earlier acceptance.
- Review all six approvals, the formal whole-cutoff comparison and each
  unexplained difference. HR and Finance accept independently. Internal
  workbook previews alone do not count.
- Check the contribution month, cutoff order and the link from the second
  net calculation to the first. Two separately accepted runs can still
  belong to different calculation chains.
- Review active Finance ownership for the eight existing procedures. Check
  the exact handover proposal and two separate board decisions. The existing
  handover page remains the source of formal authorization.
- View cutoff switches the overview to that period. Compare & Pilot opens
  the selected test period in the existing workspace. No button on this
  summary submits, approves, transfers, issues payslips or enables processing.

Keep Classic Payroll available through at least two successful cycles. A
simulation or an accepted comparison is insufficient evidence of a successful
live payroll. Review discrepancies and the first live reconciliation before
any expansion. No second unit is enabled by this change.

Run both payrollPilotProgress test files, prior payroll tests and browser
fixtures. Verify role changes, unit changes mid-request, failed and slow
reads, calendar boundaries, superseded records and the classic fallback.
Revert the overview changes to remove this panel. The additive read function
has no dependencies in the classic workflows.
