#!/bin/sh
set -eu
if [ "${VERCEL_ENV:-}" = production ] || [ "${VERCEL_GIT_COMMIT_REF:-}" != staging/loan-identity-phase-1 ]; then
  exec npm run build
fi
node tests/payrollCalculationComparisonTest.mjs
node tests/payPackageImportTest.mjs
node tests/payPackageCompletionImportTest.mjs
node tests/payPackageReceiptUploadTest.mjs
node tests/payPackageSourceValidationTest.mjs
node tests/payPackageBuilderFocusedTest.mjs
node tests/offerBuilderSmokeTest.mjs
node tests/coeApprovalRoutingSmokeTest.mjs
node tests/coeReviewBeforeApprovalSmokeTest.mjs
node tests/commendationLettersTest.mjs
node tests/incidentReportUniversalFilingSmokeTest.mjs
node tests/employeeIdCardsTest.mjs
node tests/employeeSnapshotTest.mjs
node tests/jobSocialMediaPostGeneratorSmokeTest.mjs
node tests/payrollLoansPhase1Test.mjs
node tests/payrollLoansDebtWorkflowTest.mjs
node tests/payrollLoansRoleAccessTest.mjs
node tests/loanDeductionStartDateTest.mjs
node tests/loanCsvImportTest.mjs
node tests/loanParties.mjs
node tests/companySupplements.mjs
node tests/supplementReview.mjs
cp tests/fixtures/signatureNotices.sql supabase/migrations/test_signature_notices.sql
node tests/signatureNotices.mjs
node tests/telegramServerTest.mjs
npm run build -- --outDir .loan-build-check
node tests/buildLoanPreview.mjs
node tests/loanPartiesBrowser.mjs
