# Telegram alerts

Connected, active HRIS accounts receive private alerts through `@TNGHRIS_BOT`.
The frontend uses authenticated Supabase RPCs, independently of hosting secrets.
The bot worker/webhook run on the configured `tnghris-omega.vercel.app` deployment
through `api/phone-push?telegram=dispatch|webhook`; do not change this to the UI host
without configuring that host's bot and signing secrets.

## Events

- Existing scoped HRIS notifications produce neutral approval, request result,
  document, equipment, evaluation and announcement alerts. Raw notification text
  is never sent to Telegram. Existing announcement audiences/reminders still apply.
- Transactional triggers cover task assignment, approved schedule publication,
  released payslips, onboarding/clearance ownership, helpdesk updates and punch
  correction results. These domains are excluded from the generic bridge to avoid
  duplicate delivery.
- Tasks: one reminder within 30 minutes, one overdue alert within 24 hours, and
  one BU manager escalation after one hour. Shared checklist completion and
  personal snoozes are respected. Existing snooze-wake events are bridged.
  Existing scoped operations-review and coverage notices are preserved. The daily
  escalation count also includes work in the viewer's authorized GM/Admin/BOD scope.
- Evaluations: current assignments due today/tomorrow, excluding submitted
  evaluator/subject pairs. Requirements: a daily morning reminder to each actual
  task owner, excluding completed and submitted-for-approval requirements.
- Attendance: missing punches checked after the published shift ends plus one
  hour, for today/yesterday. Uses existing eligibility, leave, exemption and
  correction rules; reminders do not change attendance or payroll.
- NTE: assigned approval, returned draft, official issuance, receipt-based
  deadline within 24 hours, explanation submitted, overdue HR review, decision
  approval and final release. Employee alerts require publication; recipients and
  pending state are checked again when claimed. No allegations or attachments.
- Daily action summary: 08:00 Asia/Manila, morning catch-up until noon, once per
  day only when nonempty. Recomputed at send time. Opt-out in My Profile.
  With summaries enabled, routine Operations, task, evaluation, onboarding, clearance and approval events are grouped in this message. The visible URL and button open My pending actions, with links to individual Operations updates. At 18:00 Manila time, the worker checks for at least three more outstanding items than the morning baseline. The follow-up is claimable only until 19:00 and has its own per-recipient daily key. A zero-work morning still records a baseline.

## Delivery and audit

My Profile also offers **Morning approvals + urgent on-call requests**. This
personal mode sends an 8 AM approvals summary (counts grouped by request
type, omitted when empty), a conditional 6 PM update using approval counts only, and separate on-call requests awaiting that user's
approval. All other automated Telegram categories are suppressed at enqueue and
claim time. Existing HRIS/email notifications are unaffected. The preference
survives reconnection and does not change anyone else's chosen mode.

On-call alerts show only the business unit, coverage dates and short request
reference, with a direct approval link. They use the current approval assignment,
exclude requests waiting for clarification, deduplicate by request/stage/revision,
and take priority over routine Telegram jobs. Completion is checked before sending.

The private database outbox deduplicates each event/recipient. A shared database
lease serializes every send, including interactive bot replies, at no more than
one message per 1.1 seconds globally. Each dispatch handles at most 25 messages
within 42 seconds, on the existing minute cron. `allow_paid_broadcast` is always
false. HTTP 429 pauses all sends for `retry_after` without exhausting attempts.
Other failures back off; blocking disconnects the matching account. Unsent jobs
expire after 24 hours; queue history is retained for 30 days. Provider timeouts
can still cause a repeated message if Telegram accepted a send before timing out.

NTE delivery events persist separately in the case audit. Opening the HRIS notice
is a separate event and never calls the receipt/acknowledgment/response workflows.
Missed response deadlines only generate a handler alert; this integration makes
no case decisions. No historical issuance or payslip messages are backfilled.

## Validation

Run `node tests/telegramDatabaseTest.mjs`,
`node tests/telegramWorkflowDatabaseTest.mjs`,
`node tests/telegramServerTest.mjs`,
`node tests/telegramConnectionServiceTest.mjs`, and `npm run build`.
Database tests use PGlite and synthetic records; provider requests are mocked.
Verify production with the connected operator's test notification rather than
creating fake employee cases or sending a team-wide test.
