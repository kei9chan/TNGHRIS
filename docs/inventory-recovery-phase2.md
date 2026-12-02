# Inventory charges and manual recovery — Phase 2

Operations Station → Inventory Recon → Recovery is the restricted employee charge register. Employees use the profile menu → My inventory charges. The same obligation appears in Loans & Debt → Inventory charges; that register links back to the case and cannot mark an inventory debt paid.

## Approval and collection flow

1. Operations submits and reviews the inventory reconciliation. Assigned Finance verifies quantities, purchase cost, corrections and confirmed loss.
2. HR Head Jed approves the proposed individual employee allocations first. Kay and Regine must then **both** approve the same report revision. A rejection prevents case creation. A preparer, Finance verifier or employee included in the proposal cannot approve their own proposal.
3. HR opens one case per employee from an approved allocation. The case uses one canonical `payroll_debts` record with inventory provenance. An existing, uncollected NTE obligation can be linked by debt ID when the employee, entity and amount match. Existing NTE debts require review before creating another obligation; historical posted NTE collections cannot be silently imported or duplicated.
4. HR attaches an employee-specific notice, records the signed authority basis, date, reference and exact agreed installments, then uploads the matching signed authority. Jed verifies the authority and employee response; assigned Finance independently accepts it. Notice acknowledgement or an employee response is not deduction consent. No automatic NTE or disciplinary decision is created.
5. HR or the employee records an actual external payroll deduction, direct payment or refund. Payroll proof requires the employee deduction line **and** separate settlement evidence. Direct payments/refunds require the receipt **and** separate settlement evidence. Documents are private and visible only to the employee and authorized case reviewers; upload employee-specific extracts and redacted settlement records.
6. Submission reserves the claimed amount but does not reduce the balance. Assigned Finance must independently verify the evidence, actual amount, payment date and employee transaction line. Finance cannot verify its own prepared, submitted or uploaded proof. Verification appends an immutable financial event and updates the canonical balance in one transaction.
7. Accounting records its own journal/receivable reference, employee line, posting date and review reason in the Accounting tab. This is separate from collection. Liability postings and recovery-event postings retain distinct confirmations; a corrected confirmation preserves its predecessor.

Lenny Rose Casas remains the designated Finance reviewer. Jed uses the active TNG-117 HR account; Kay uses the active TNG-001 BOD account; Regine retains the assigned BOD route. The migration changes module routing only, not global roles.

## Amounts and corrections

- Confirmed loss remains the Finance-verified inventory shortage after corrections; overages remain separate.
- Approved liability is the latest fully approved employee allocation. Pending proof is reserved, not recovered.
- Verified net recovery = verified receipts/deductions − verified recovery reversals − verified refunds.
- Remaining employee balance = max(approved liability − verified net recovery − approved waivers/write-offs, 0).
- Refund due = max(verified net recovery − approved liability, 0). A refund record documents money actually returned outside HRIS; it never sends money.
- The Recovery dashboard labels payment-date totals separately from all-time balances and write-offs. Report-period loss totals remain in the reconciliation dashboard.
- Partial deductions record only the actual amount. Skipping or deferring an uncollected cutoff does not count as paid and requires revised signed authority. Previously collected cutoffs remain in history.
- Employee disputes hold collection. Jed records resolution and a new authority review is required.
- Report revision immediately holds collection. HR can adopt a newly approved revision after all three charge decision makers approve, including removal of liability. Existing recoveries remain; excess write-offs are reinstated and overcollection becomes refund due.
- Waivers/write-offs require Jed followed by both Kay and Regine. Recovery reversals require independent Finance and append a linked event instead of editing the original payment.
- Transfers retain the original business unit/entity and the same canonical debt. Inactive employees cannot receive new external-payroll recovery entries; use a documented direct settlement. No final-pay offset is automatic.

## Payroll boundary and access

Inventory debts stay `Paused` while outstanding and `Completed` only when their ledger-derived balance reaches zero. Automatic payroll, generic mark-paid and legacy NTE schedule mutation are blocked for linked inventory cases. No payroll access scope is enabled and no loan-ledger deduction is created by this release. Phase 3 would be a separately authorized payroll integration after payroll is working.

The private inventory schema exposes narrow RPC endpoints. Its tables deny direct client access. Private storage permits authorized inserts and short-lived reads, never overwrite or delete, even under broader legacy storage policies. Financial events, accounting confirmations and audit entries are immutable. Each mutation checks the active identity, capability, optimistic version and request idempotency. Per-case/report locks serialize claims, approval changes and corrections. Unique transaction/employee lines and primary proof fingerprints prevent duplicate recovery claims.

## Verification

- `npm run build` passes. Repository-wide type checking retains the existing 59 errors; no new errors were introduced.
- `npm run test:inventory-recon`: 13 isolated Phase 1 migration/model scenarios.
- `npm run test:inventory-recovery`: 18 actual PostgreSQL-compatible PGlite scenarios exercising both migrations, sequential approvals, private access, authority, independent Finance, reservations, exact balances, duplicate references/evidence, storage restrictions, disputes, write-offs, reversals, corrected principal, refunds, transfers and exits.
- Existing Loans & Debt workflow and Incident → NTE smoke tests pass.
- Synthetic fixtures verify ₱48,500 shortage − ₱6,500 correction = ₱42,000 confirmed loss; ₱30,000 allocation; ₱12,000 verified recovery leaves ₱18,000. Another ₱10,000 charge with ₱2,000 scheduled and only ₱1,500 received leaves ₱8,500.
- Release checks: verify the signed-in routing, Recovery register and employee page after deployment without creating real financial records. Database scenarios use synthetic fixtures; no production charge lifecycle is exercised.

No real inventory report, employee debt, recovery, deduction, refund or notification is seeded during release.
