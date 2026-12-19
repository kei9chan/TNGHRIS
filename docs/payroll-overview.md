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
for test in payrollOverview payrollOverviewGuards payrollHome payrollHandoverQueue payrollNavigationRender payrollRateCutoff payPackageReadiness payrollCalculationComparison payrollCalculationUi payrollCompleteJourney payrollApprovalHandover payrollApprovalHandoverUi payrollScenarioAccess payrollCompletionUi payrollActionFeedback payrollPreparationSnapshot payrollFinanceDefaults payrollOptionalFinance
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
