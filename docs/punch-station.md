# Punch Station implementation and offline backup

Open **Punch Station** beside **Operations Station** in the HRIS menu. The dedicated document at `/punch-station/` has a separate Home Screen identity and launch URL. Existing tablets with a real badge credential open the regular clock automatically.

## My Profile → Punch Station

Use the card below your profile header to try two temporary live scans. The first creates a reference in memory. The second compares against it. The test clears on exit, failure, completion or after five minutes. Profile uploads are for visual review only.

When enrollment is open, eligible staff can select **Request face registration**. A request appears at the top of the scoped HR volunteer list. It can be cancelled before invitation and expires with the pilot. It does not reserve a place or authorize enrollment. HR must verify identity in person and issue the one-time invitation. Complete **Enroll with HR** on the paired iPad, then refresh My Profile to see the status.

**Set my PIN** lets an active employee choose a first six-digit personal PIN. Only HR can activate access or reset it. The one-time invitation and private volunteer test ID are separate from the personal PIN. Run `node tests/punchProfile.mjs` for the database checks.

## Gootopia MOA iPad test

1. Use a dedicated, signed-out iPad. Open the station in Safari, choose Share → Add to Home Screen, enable Open as Web App when available and launch Punch Station from the icon.
2. On a separate signed-in device, an authorized MOA attendance administrator opens Payroll → Attendance Devices & Punch Station → Gootopia MOA and selects Generate setup code. Enter the single-use code in Pair iPad within ten minutes. Renew or release the 30-day pairing from that same HRIS panel.
3. Use Test lock and Guided Access with Motion disabled and Touch enabled. Test rotation, switching apps and relaunching after restart on the physical iPad. The web app cannot enforce an iPadOS lock. Do not leave a personal account signed in.
4. Trial ID 102480 runs the walkthrough. It is a demo value only. On the paired iPad, try the personal camera check in a private space. The test reference stays in memory for at most five minutes and is cleared on exit, a second failure or completing the trial. The movement challenge is experimental. Never use this result for employment or pay decisions.
5. The test registration is separate from badge devices and the real attendance queue. It periodically rechecks access and stops on lost connectivity, expiry, detected rotation or revocation. The personal check cannot enroll staff. Test mode never submits attendance or writes payroll. Keep the regular clock official. Complete device and privacy checks before staff testing.

### Face check and enrollment

Look ahead with both eyes open. Turn a little toward the first arrow. Face forward for the next arrow, then turn toward it. They can point the same way. Return to the camera and blink once slowly. A short tone marks each step. A double chime means reopen both eyes. On a muted device, follow the green prompt. Blue shows the next action, green confirms tracking or progress, amber asks for a correction and red shows a failed check. The camera guide uses the visible part of the front camera preview, including portrait and letterboxed video.

The old flow let the second turn end before it began sampling for a blink. A blink on returning could be lost during recalibration. The updated flow measures both eyes during the existing neutral hold between the arrows. It accepts a qualifying blink on the final return or coaches a deliberate blink if needed. Both eyes must close relative to their own open baselines on at least two fresh matched frames separated by 75 ms, then reopen. Keep the randomized directions and variable pause. Removing either check would need separate presentation attack testing.

Each scan runs on-device. A lost video callback can recover only when playback time and a separate displayed-frame counter advance. On older browsers with neither API, the legacy media-time fallback remains. Held or regressed frames cannot advance the challenge on the native path. Brief tracking interruptions need two fresh matching frames before continuing. Time without a match earns no credit. Repeated uncertainty or a gap of at least 2.6 seconds requires a fresh challenge with the original anchor. A 7.5-second sustained loss, strong identity mismatch or multiple faces stops the check. The movement deadline remains 45 seconds.

The 416-pixel detector tries other scales on uncertain frames and adds a 480-pixel second-person check at entry, after loss, periodically and during final confirmation. Enrollment checks lighting and sharpness and selects the most central of three consistent frontal samples. Only one encrypted vector remains on the paired iPad after supervised confirmation. My Profile practice clears all samples. Existing matching distances, consent, HR witness, access controls, storage format and official badge/PIN photo behavior remain unchanged.

**Camera diagnostics** is available under Payroll → Attendance Devices & Punch Station → Gootopia MOA · iPad test for a signed-in active Admin with MOA attendance administration rights. Use a private browser on the device being tested, never leave a signed-in HRIS session on the shared station, and opt in before starting the camera. It shows live detection confidence, eye ratios, head offset, mean brightness, sharpness, analysis time, processed frame rate, step and reason. Measurements clear at the end of the check. It does not connect remotely to an employee camera. Access is rechecked at launch and during the test.

Run `node tests/moaTracking.mjs`, `node tests/moaFaceMotion.mjs`, `node tests/moaMotionTiming.mjs`, `node tests/moaCameraQuality.mjs`, `node tests/moaFrameBrowser.mjs`, `node tests/moaFaceDiagnostics.mjs`, `node tests/moaHRBrowser.mjs`, `node tests/punchProfile.mjs` and `node tests/punchStationTest.mjs`. After `npm run build`, run `node tests/moaInferenceBenchmark.mjs` and the full replay test below. Both timing and inference scripts accept an optional prior source directory containing punch-station for comparisons. The controller timings use scripted input only. Detector benchmarks use local WASM and a vendor test image.

### Phase 4 · Test the paired camera before enrollment

On the signed-out paired iPad, choose **Start station test → Run camera checks**. This works with volunteer enrollment off. The personal self-test and volunteer path use the same camera, matching and movement logic. The camera checks use a temporary local reference and have no action that can submit a punch or open the volunteer pilot. Keep the regular HRIS clock in service.

1. A supervising operator should prepare a photo and a short recording of their own face turning and blinking on a second device. Work in a private area, away from employees and guests. Check the notice, then set a live reference.
2. Try a fresh live match in normal light. The two arrows are drawn independently per attempt. If a picture or recording happens to match, stop the pilot and tell HR. Do not enroll volunteers until the issue is resolved.
3. Test the **Still photo** and **Video replay** separately. Keep your own face outside the frame, show only the test material and let the timer finish. Each check may take 45 seconds. A blocked result means the presented sample did not complete that challenge. An unclear view, face mismatch or camera error is inconclusive. Repeat in better conditions.
4. Try **Dim light** using your own live face and look for the hint. Restore normal lighting. An overexposure warning asks you to move away from direct light. Checks detect extreme exposure, not all unfavorable conditions.
5. Note the outcome and displayed seconds for each sample, then choose **End and clear**. Times include setup and camera processing, not a whole attendance transaction. Repeat at the actual mounting height in both busy and quiet lighting conditions. Confirm in-person that an extra face ends the scan and the next person cannot inherit the previous session.

These checks clear on exit, cancellation, app switching or the five-minute timeout. An unexpected match stops that local session and clears the reference. It does not change the HR enrollment setting. No operator photos, scores or reports are sent to HR. HR must review the physical results separately. A face matching two random directions and a blink is still a heuristic. A replay that follows the cues could match. Do not treat a small trial as proof of spoof resistance.

Run `node tests/moaCameraQuality.mjs` for exposure, timing and result handling. After the production build, run `MOA_FULL_REPLAY=1 node tests/moaStationBrowser.mjs` to include the full motion deadlines and an in-memory WebM of a moving vendor fixture. The face model processes a still, video, blank, dark, bright and multiple-face frames. Scripted landmarks cover turn sequences, mismatches and the false-accept stop. These automated tests cannot validate physical presentation attacks or an iPad camera.

### Supervised volunteer trial

Enrollment starts **off**. Use the regular clock for every shift and break. Test punches are experimental, require connectivity and cannot be used for payroll or employment decisions. Complete the physical iPad tests and the organization’s privacy review before any volunteer participates.

1. A scoped HR Staff member or HR Manager opens **Volunteer enrollment & test punches** on the paired device’s HRIS setup panel. Confirm the mounted iPad and lock checks, documented notice and basis, and continued access to the regular clock. Opening the trial allows up to ten volunteers for 14 days or until the existing pairing expires, whichever comes first.
2. Choose an active Gootopia MOA employee within scope. Verify their identity in person and document their choice. Generate the single-use enrollment code and stay with them. It expires within ten minutes. On the iPad choose **Start station test**. Allow up to 45 seconds for the volunteer options to appear.
3. The volunteer chooses **Enroll with HR**, enters the 12 digits, opts in and completes the live challenge. After saving, remember the private eight-digit test ID and tap **Done**. Use **Volunteer test clock** with this ID, complete the one-to-one check and confirm the test punch. The test alternates in and out. One retry is available. If a result is unclear, HR should refresh **Test activity** before another attempt.
4. Select **Remove & erase** for withdrawal or before issuing a replacement invitation. Cancel unused invitations. The opener or a scoped HR Manager can end the trial early. Unpairing also ends the trial. Loss of eligibility is checked on each request and by a once-per-minute cleanup job.

The encrypted reference stays on the paired iPad. No face images or vectors are sent by the trial API. Removing a volunteer or ending the trial erases the server key share, identifiers and linked test activity from the live pilot tables. The iPad discards unreadable ciphertext at the next successful sync. Administrative events with an actor or random slot ID expire after 30 days. Device loss, storage eviction or reset requires a new enrollment. Browser checks depend on a trusted device and do not establish fraud resistance.

Run `node tests/moaVolunteers.mjs` and `node tests/moaHRBrowser.mjs` in addition to the station tests. These use the migrations in an isolated database with synthetic identities and a simulated scheduler. Never smoke-test by enrolling a real employee or submitting an official punch.

### Phase 6 · Compare test punches with official attendance

On the paired station, a successful local check allows a single confirmation for the same volunteer slot, ticket and action within 20 seconds. The server checks the paired device, authorized test window, participant, ticket and action. The camera decision runs on the trusted tablet. The server receives no face data and cannot independently attest the camera result.

In Attendance Devices, open **Gootopia MOA → Volunteer enrollment & test punches → Compare attendance**. Access requires scoped MOA HR attendance authority and Timekeeping view permission. During the active pilot, filter by volunteer or Manila work date. Open a day to see the roster, official attendance, first attempt and confirmed iPad times. Only days with confirmed volunteer punches appear.

The read-only comparison uses the current timekeeping inputs, including corrections and selected imports. For unambiguous pairs it replays the interpreter in memory with the confirmed times and official breaks. It shows changes to clock, regular, late and undertime minutes. Review missing or duplicate punches, ambiguous schedules and break conflicts before drawing conclusions. No final pay amounts or frozen cutoff results are calculated. Ending the trial or removing a volunteer removes access to the related comparison.

Run `node tests/moaComparison.mjs` and `node tests/moaAttendanceComparison.mjs` with synthetic test records.

### Phase 7 · Run a two-week parallel trial at Gootopia MOA

This release provides the pilot controls. It leaves enrollment off until authorized MOA HR opens a window. The trial uses face checks only. Fingerprints remain on hold. The regular clock is official for all punches and breaks.

1. On the mounted iPad, run the private camera and lock tests above. Use a second signed-in device for HR. Resolve inconclusive checks before continuing. Complete the existing readiness and privacy review with HR before enrolling anyone.
2. In **Attendance Devices → Gootopia MOA → Volunteer enrollment & test punches**, check the renewal date. Select **Pilot setup** and open the window only when the team is ready. Up to ten volunteers may participate. The window lasts 14 days or until pairing expires. Pausing does not extend it.
3. Verify each volunteer in person and use the existing enrollment code process. For each arrival and departure, use the official clock first, then the iPad test clock. Leave breaks on the official clock. On failure use the one retry or ask a supervisor. If the official clock also fails, follow the existing manual log and attendance correction procedure.
4. Each day, open **Daily review** and refresh. Choose the Manila date and use **Compare attendance** to check the two clocks with the proper Timekeeping permission. Record counts of missing and duplicate punches, unexplained payroll time differences, kiosk escapes, wrong-person tests and replay results. An unmeasured count stays blank. Enter zero only for checks actually made. A declined or missed face check alone never establishes an absence.
5. On a separate operator screen, **Time a five-person line** measures arrival to departure for five people who arrive together, including their waits. Time each departure once. The timer is local and clears when leaving the screen. HR records the largest observed waiting line separately.
6. Before ending the window or its expiry, use **Print daily summary** for the aggregate results if a copy is needed. Keep it within the approved HR retention process. Ending, unpairing or expiring a window erases its linked daily reviews. Removing a volunteer erases their attempts and changes the computed totals. Daily observations are site-wide counts with no participant identifiers.

**Interpreting results.** The daily view uses the date the server accepted the test ID, including for checks completed after midnight. A 14-day window can touch 15 calendar dates. The summary uses all scoped attempts by retained volunteers, including beyond the latest 100 activity rows. The target is at least 98% of closed checks confirmed in one or two tries and under 10 seconds on average from an accepted test ID to a confirmed punch. This measures completion, not identity accuracy. Canceled and expired checks count as incomplete. Enrollments and open checks stay outside the completion rate. Average seconds include retries on confirmed checks and exclude ID entry and queue time.

**Pausing safely.** A saved increase in accepted wrong-person tests, accepted photo or video tests, kiosk escapes or unexplained payroll differences pauses volunteer testing. HR can also pause directly, including before counts are known. Report a match during the local camera checks to HR immediately. Local tests never upload their results. The server blocks new tests, invitations and pending confirmations while paused. Outstanding checks close and partial enrollment must restart with HR. Enrolled profiles remain in place. The iPad updates at the next check, normally within 45 seconds, or on an affected request. The opener or scoped HR manager must investigate, retest and confirm before resuming. Correcting a count never restarts testing by itself. No result turns on official face clocking.

Run `node tests/moaPilotDaily.mjs`, `node tests/moaDailyPilotBrowser.mjs`, `node tests/moaQueueTimer.mjs` and `node tests/moaHRBrowser.mjs`. After building, the station browser suite covers pausing between a face check and confirmation, preserving the active profile and requiring a fresh check after resumption.

## ID barcode and PIN clock

Open **Punch Station → Test a sample barcode** on the signed-out iPad. Scan the printed or on-screen Code 128 sample DEMO0001. This local test has no lookup, attendance submission, photo storage or pairing. Check distance, glare, reading from both paper and a screen, a denied camera and re-opening the installed app. The sample is blocked on the work clock.

Under **Attendance devices → Employee ID barcodes, PINs and photo review**, choose the actual site. Register and pair an ID station or use an existing kiosk. Pairing an existing device revokes the previous token. Copy the credential to **Set up ID & PIN clock** on the dedicated signed-out tablet, never into a URL. The face pilot uses a separate test credential. Do not leave HR signed in on a shared device.

Choose the employee, generate a random Code 128 barcode, give a reason and save. Download the private label immediately and securely issue it on the employee ID. Only a hash is retained in credentials. A new code replaces the previous badge. The camera also supports an existing registered Code 128 value with 8–128 letters, digits, underscores or hyphens. Prefer the 20-digit generated labels for scan reliability. Avoid employee numbers as barcodes. In **My Profile → Punch Station** employees can create their first six-digit PIN. HR controls access and resets.

Tap **Scan ID barcode** and hold the bars across the green line. The scanner checks the Code 128 checksum on two different frames, stops the camera and uses the existing badge credential. Lower the ID, check the name and select a clock or break action. The online fallback uses the employee number and six-digit PIN. Scanning alone never records a punch. A photo notice is visible before both methods. The first use of the camera reads only the barcode. An attendance action starts a separate cancellable photo countdown.

The local AI detector looks for one visible face in the same frame used for the attendance photo. Only a visibility category accompanies the existing audit photo. No biometric references, landmarks, video or other frames are saved. HR can filter the latest 200 captures by missing or multiple faces and unavailable checks. No face matching, automatic discipline or pay decisions occur. A copied ID, screen or who actually presented the badge cannot be verified by this detector. Compare the captured and profile photos under the existing audited permissions when investigating misuse.

Deploy the photo-check migration before the client. Preserve the old submission endpoint for older encrypted queues. To test locally run the build, then `node tests/punchBarcodeBrowser.mjs`, `node tests/punchPhotoCheck.mjs`, `node tests/punchPhotoNotice.mjs`, `node tests/punchOfflineShell.mjs` and `node tests/punchProfile.mjs`. Use only synthetic attendance in automated tests. Physical acceptance requires the actual mounted tablet.

### Pairing and access

The dedicated public entry point does not mount HRIS Auth/Settings providers. Its RPC client always uses the anonymous project role and an expiring device capability, never the employee's HRIS session. Only explicitly paired active devices may submit. HR can revoke via Attendance Devices or rotate pairing. No employee credentials are provisioned automatically.

### Optional external badge reader for Samsung Tab A9 / A9+ and ACS ACR1552U

Configure ACR1552U **keyboard emulation**, alphanumeric UID output, terminating Enter, using ACS's Windows configuration utility before connecting through compatible USB OTG. ACS documents keyboard mode and Android support at https://www.acs.com.hk/en/products/575/. Raw PC/SC mode is not implemented by this web app. Physical reader, OTG, concurrent charging and tablet browser testing are still required. UID badges are cloneable identifiers, not cryptographic proof of identity. Badge possession plus disclosed audit photo is the requested workflow; employee-ID + PIN is the online fallback.

## Photo and evidence safeguards

The station shows a photo notice before the employee selects a punch action. Tapping a clock or break action opens the camera and starts a cancellable two-second countdown once the preview is ready. The station closes the camera after capture, cancellation, handoff or failure. An authorized supervisor can separately request a ten-second preview. Valid online credentials and attendance checks allow automatic acceptance. Only authorized staff can inspect the saved photo when needed. The badge and PIN flow does not automatically match faces. Fingerprint readers remain outside this release.

Run `node tests/punchPhotoNotice.mjs` and, after building, `node tests/punchOfflineShell.mjs`.

Each accepted punch has a JPEG in a private database schema, atomically committed with the original attendance event/time_events row. No public storage URLs exist. HR photo reads are authorized using existing scoped attendance authority and audited. The UI takes a still, not a recording; no facial encodings/matching are performed. Employee PINs are bcrypt-hashed and per-subject/device attempt limits are enforced. Supervisor PIN is a separate 8–12 digit credential with active role checks, short-lived tickets and limited diagnostic actions.

## Offline prompt addition (implemented)

- Online setup must prepare the kiosk-only service-worker shell before offline use.
- Standby identifies offline/unverified connectivity. Only badge captures are allowed offline; PIN fallback is online-only.
- Capture action, device-reported time and required photo to AES-GCM encrypted IndexedDB with a non-extractable local key. No employee directory or PIN verifier is cached.
- Display “Captured on this tablet. Pending sync and HR verification. Do not punch again.” Never call an offline capture accepted attendance.
- Sync in chronological order with a stable attempt UUID. Keep evidence until server acknowledgement. Require the original device identity when syncing after re-pairing.
- Server retains captured and received times. Offline and delayed submissions stay in the HR queue, outside attendance/payroll totals, until authorized review.
- HR checks photo, active credentials, actual shift date and sequence. Existing published-schedule/attendance transition validators apply. Unknown badges need the established attendance correction process. No disciplinary decisions are automated.
- Limit local queue to 200 captures. If storage/camera fails or the tablet is unavailable, use supervisor manual log → authorized attendance correction. A hotspot is an operational first backup.
- Device reset, browser data clearing, storage eviction or loss can destroy unsynced records. Local encryption does not defeat a compromised tablet or same-origin malicious script. Use a managed, locked-down dedicated tablet/browser.

## Rollout limitations

Physical badge testing and real-camera employee testing cannot be certified from the development environment. Photo-retention duration requires the company's policy; this release does not silently purge evidence. Use the existing data-retention process until an approved automated period is configured. Normal kiosk camera capture cannot prove that the person holding the badge is its owner. Kiosk photo review remains manual.

The public page does not provide general HR dashboards or employee-history access. HR audit lists are limited to the newest 200 captures / 100 attempts within scope; broader historical reporting is not added in this focused release.
