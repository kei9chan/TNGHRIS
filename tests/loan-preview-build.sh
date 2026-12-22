#!/bin/sh
set -eu
if [ "${VERCEL_ENV:-}" = production ] || [ "${VERCEL_GIT_COMMIT_REF:-}" != staging/loan-identity-phase-1 ]; then
  exec npm run build
fi
node tests/payrollCalculationComparisonTest.mjs
node tests/payPackageImportTest.mjs
node tests/employeeIdCardsTest.mjs
node tests/employeeSnapshotTest.mjs
node tests/jobSocialMediaPostGeneratorSmokeTest.mjs
node tests/payrollLoansPhase1Test.mjs
node tests/payrollLoansDebtWorkflowTest.mjs
node tests/payrollLoansRoleAccessTest.mjs
node tests/loanDeductionStartDateTest.mjs
node tests/loanCsvImportTest.mjs
node tests/loanParties.mjs
npm run build -- --outDir .loan-build-check
node tests/buildLoanPreview.mjs
node tests/loanPartiesBrowser.mjs
