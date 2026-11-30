# Balay Balay Telegram 86 reporting

An authorized BOD, operations administrator or responsible BU manager connects their personal Telegram in HRIS and sends this in the Inflatable operations group:

```
/setup86@TNGHRIS_BOT balay
```

Wait for the bot's activation reply. Monitoring starts from activation; it does not read old group history. Reporters must also connect their personal Telegram accounts to HRIS and belong to the business unit. The bot processes explicit reporting commands, not ordinary conversation, forwarded reports, photos or messages from other bots. No paid broadcast or AI parsing service is used.

## Reports and deadlines

Send an AM report from 7:30 AM and a PM report from 5:30 PM. The scheduled times are 8 AM and 6 PM, with grace through 8:30 AM and 6:30 PM, Philippine time. Later submissions are recorded as late. The bot prompts at the scheduled time and flags missing reports after grace. Missing reports do not count as stock-outs.

When everything is available:

```
/report86@TNGHRIS_BOT AM CLEAR
```

Otherwise use one line per unavailable item, with a reason and a future estimated availability date/time (24-hour Philippine time). Replace AM with PM for the evening report:

```
/report86@TNGHRIS_BOT AM
Chicken wings | Supplier delivery delayed | 2026-12-01 14:00
```

Up to 20 items per report. One accepted report per AM/PM period; duplicate messages do not add to the count. The confirmation supplies item IDs. Repeated reports of the same named item share one open availability follow-up, while each reporting period remains recorded.

## Availability follow-up

The bot follows up when an ETA passes, at most one consolidated group message per hour. To revise an estimate:

```
/eta86@TNGHRIS_BOT 42 | 2026-12-01 15:00 | Supplier confirmed revised delivery
```

To confirm availability:

```
/available86@TNGHRIS_BOT 42 | Delivered and kitchen confirmed ready
```

Use the actual item ID from the bot. Availability confirmation closes all open records with that same item name in this group. An explicit CLEAR report closes earlier open items unless they were updated after that report was sent. Previous stock-out reports still remain in the rolling count. Original estimates and changes are retained in the audit records.

Use `/status86@TNGHRIS_BOT` for open items and `/help86@TNGHRIS_BOT` for the format.

## Five reports in 14 days

The threshold means five separate AM/PM reporting periods containing at least one 86 in the current date plus preceding 13 Philippine calendar dates. Multiple items in one report count as one period. Continuing unavailability reported in both AM and PM counts as two periods.

At the threshold, HRIS automatically creates one incident review with report evidence and assigns an active HR Manager when one is configured. It requests NTE preparation; HR must verify causes and select the responsible employee before creating an employee-specific NTE. The existing NTE approval and official issuance workflow remains required. No misconduct finding, penalty, employee acknowledgment or NTE issuance is automated from a stock-out count. Incident/NTE details are never posted in the group. A further incident is not created within 14 days of the preceding escalation.

## HRIS tracker and controls

Operations Station → **86 Reports** shows on-time, late, missing and upcoming periods, open items, estimates, confirmed availability, recent reports and incident-review counts. Access follows business-unit management and HR permissions.

Authorized managers can pause/resume from HRIS, or send `/pause86@TNGHRIS_BOT` in the group. A blocked bot pauses the monitor. Only one group per business unit/venue can be active at a time.

Messages share the existing global Telegram delivery lock. Group messages are separated by at least four seconds; provider `retry_after` pauses are honored and paid broadcasts remain disabled. Busy queues or Telegram outages can delay delivery. No synthetic production reports should be submitted to test the disciplinary threshold.
