# Inventory reconciliation — Phase 1

Entry: Operations Station → Inventory Recon. Navigation and data use independent inventory permissions, so assigned Finance users do not require Guest Pulse access.

## Operating flow

1. Select the business unit. A scoped BUM, GM, Operations Director, BOD/Admin, or delegated uploader creates the location/period report. Save an empty draft to schedule an expected submission. Company/legal entity is required and manually entered; Finance validates it.
2. Import XLSX/CSV with column mapping and preview, or enter structured quantities and purchase/inventory cost. Attach the original PDF, XLSX, CSV or image in private storage. Every submitted revision requires its own report attachment.
3. Operations reviews counts, explanation and supporting documents.
4. Assigned Finance manually verifies counts, cost, corrections and allocation, with a required working-paper/reference and checklist confirmation.
5. If there are employee charge proposals, Regine receives the BOD decision in Approval Center and Inventory Recon. Her decision is recorded against the exact verified report version, amount, employee/item allocation and evidence history.

Finance routing resolves the unique active, auth-linked employee TNG-067 with Finance Staff authority (Lenny Rose Casas). BOD routing resolves the unique active, auth-linked Regine Que with Board of Director authority. This migration does not change anyone's global HRIS roles. Missing/ambiguous identities fail closed; the Access view shows routing readiness. New business units require an explicit routing setup; no automatic substitute approver.

## What the amounts mean

- Reported shortage = sum of positive book-minus-counted quantity × unit cost, rounded per item to two decimals. Overages are separate, not netted silently.
- Corrections require a reason and cannot exceed the associated shortage. Confirmed loss is shown as verified only after Finance verifies it.
- Proposed charges are linked to individual employees and affected inventory items. Each item's total proposed charge cannot exceed its corrected loss. Employee proposals plus company-absorbed allocation cannot exceed the report's loss.
- Approved charge proposals indicate Regine's decision only. They are not authority-to-deduct documents, employee debt postings, deductions or recovery receipts.
- Recovery, deduction execution, employee response/authority and Finance verification of actual charging or payment remain Phase 2. This phase does not change payroll mode, post to payroll/debt ledgers, or generate NTEs/notifications.
- Register/overview periods filter on overlapping inventory periods. The register caps results at 200 and warns that totals cover displayed records. Completeness covers explicitly scheduled location/period reports; it cannot infer unscheduled reports. Approval Center lists the oldest 100 assigned reviews across all periods and shows the full pending count.

## Controls

BU-scoped capabilities are checked server-side for every action and private file read. Delegated uploaders see only their own reports. General staff cannot browse the register. Reports/evidence/audit tables are not exposed directly through the API. File URLs expire after 60 seconds; a previously issued URL remains usable until it expires. Uploaded objects cannot be overwritten or deleted by app users. Uploads are limited to 10 MB and a file-type allowlist; no antivirus claim is made.

Independent Finance and BOD checks reject the creator, most recent preparer and submitter. Optimistic report versions prevent stale approval. Repeated request IDs are idempotent and require identical actor/target/payload. Revision resets Finance and BOD approvals while retaining prior submitted/approved snapshots. File hashes prevent duplicate attachments within a revision; interrupted uploads resume the same pending reservation. The app audits workflow changes and exports. No user-facing real financial transactions are seeded.

## Verification and rollout

Run `npm run test:inventory-recon`, `npm run build`, and the existing Operations/approval regressions. The inventory test executes the migration in PGlite against isolated fixture identities with real scoped-role helper semantics. It exercises RLS, storage boundaries even under a broad legacy policy, workflow ordering, independent decisions, exact amounts, per-item allocation caps, duplicate handling, revisions, imports and dashboard definitions.

Apply `20261202102933_inventory_reconciliation_phase1.sql` before deploying the UI. Verify routing identities and private bucket settings, then check the Supabase security advisor. Deploy through the repository's existing production pipeline. Roll back the UI by reverting this change if needed; preserve the additive private database schema and its audit/evidence records. Do not delete inventory data to roll back a screen.

Validated for this change: 13 inventory integration scenarios, Operations Station database/persistence, employee preview and Guest Pulse manager/task agenda regressions pass; production build passes. Full TypeScript checking has 59 pre-existing diagnostics and no added diagnostics after line-number normalization. The broader approval smoke test has the same five dashboard failures on the unchanged base commit f877ded; these are outside the inventory change.

Production database migration applied 2 December 2026. All eight existing business units resolve to Lenny and Regine. The bucket is private. Security advisor reports only expected informational no-policy notices on the five private RPC-only tables; direct table privileges are revoked. No inventory reports, employee debts or payment batches were created during rollout.
