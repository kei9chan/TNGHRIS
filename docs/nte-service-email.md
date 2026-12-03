# Email after documented NTE service

Recording personal/other documented service, or the employee acknowledging
receipt, inserts the one receipt for an issued NTE. That insert queues one
service email; editing the NTE or saving the receipt again cannot queue another.
Existing historical receipts are not backfilled. Issuance-only emails are
replaced; acknowledgment and deadline reminders remain separate workflows.

The queue snapshots the saved document HTML, service timestamp, employee first
name and registered email. CC uses the approved department UNIT_HEAD when unique,
otherwise the employee's established reporting manager, plus the designated HR
address. BOD recipients are not copied, including when a director is the reporting
head; they monitor the NTE in HRIS. Ambiguous/missing routing fails with an HR notification rather
than guessing or omitting a confidential recipient. Duplicate CC addresses and
the employee's own address are removed from CC.

The server renders the frozen HTML, embedded images and signatures to a PDF
without executing document scripts or accessing the network. Current NTEs embed
their images. An external image causes a render failure rather than silently
dropping part of the notice. The PDF bytes, SHA-256 and complete provider payload
are saved before sending. Retrying after a notice/template/profile edit reuses
the attachment and payload. HR can repair routing before any provider attempt;
once a provider attempt starts, the payload cannot change.

Subject: `Confidential | Notice to Explain`. The body uses the approved wording
and actual service date in Asia/Manila. The sender uses the existing server email
configuration. Recipients, attempt and send timestamps, status, provider ID and
PDF hash are written to the NTE activity log. `Sent` means provider acceptance,
not proof that the employee read the email.

Active HR/Admin users receive an HRIS notification on failure. Only authorized
HR/Admin with access to that NTE, excluding the recipient themselves, can retry.
Employee viewers can download their archived PDF but cannot see CC or retry.
Retries reuse the unique `nte-service/<delivery UUID>` provider idempotency key.
Uncertain attempts older than 23 hours are blocked for provider-history review
because the provider retains idempotency keys for 24 hours. They must never be
reset blindly. Failed sends are not automatically retried; unreachable workers
are retried a maximum of three times before an HR alert.

Deployment: apply the migration (worker disabled), deploy the API/UI, verify the
server renderer and RPC permissions, configure the designated HR recipient
in `private.nte_service_email_settings`, then enable its singleton. The existing
database cron dispatches short-lived, one-use tokens every minute. The existing `/api/cron/approval-reminders` endpoint handles token-authenticated
service-email POSTs separately from its cron-authenticated reminder GET. The API accepts
only a token; callers cannot supply HTML, recipients or arbitrary attachments.

Validation: `node tests/nteServiceEmailTest.mjs` and
`node tests/nteServicePdfTest.mjs`. The latter renders a real multi-page synthetic
notice and requires `pdftotext`; it sends no email. Production tests must not
create a receipt for a real NTE or send test messages to employees.
