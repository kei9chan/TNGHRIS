# Punch Station implementation and offline backup

Open **Punch Station** beside **Operations Station** in the HRIS menu. The dedicated document at `/punch-station/` has a separate Home Screen identity and launch URL. Existing tablets with a real badge credential open the regular clock automatically.

## Gootopia MOA iPad test

1. Use a dedicated, signed-out iPad. Open the station in Safari, choose Share → Add to Home Screen, enable Open as Web App when available and launch Punch Station from the icon.
2. On a separate signed-in device, an authorized MOA attendance administrator opens Payroll → Attendance Devices & Punch Station → Gootopia MOA and selects Generate setup code. Enter the single-use code in Pair iPad within ten minutes. Renew or release the 30-day pairing from that same HRIS panel.
3. Use Test lock and Guided Access with Motion disabled and Touch enabled. Test rotation, switching apps and relaunching after restart on the physical iPad. The web app cannot enforce an iPadOS lock. Do not leave a personal account signed in.
4. Trial ID 1024 runs the walkthrough. The optional camera test is for the supervising operator’s own face in a private space. The test reference stays in memory for at most five minutes and is cleared on exit, a second failure or completing the trial. The movement challenge is experimental. Never use this result for employment or pay decisions.
5. The test registration is separate from badge devices and the real attendance queue. It periodically rechecks access and stops on lost connectivity, expiry, detected rotation or revocation. It cannot enroll staff, submit attendance or write payroll. Keep the regular clock official. Complete device and privacy checks before staff testing.

The live check shows five prompts. Look ahead with both eyes open, turn slightly as directed, return to center, close both eyes, then reopen. Wait for step 4 before closing. Hold for two seconds or open at the chime. If the iPad is silent, reopen after two seconds and check for the green confirmation. A partial blink or a missed eye is explained on the screen. Setup and the movement check each have a separate 45-second limit.

The app measures each eye against its own centered readings and checks for sustained closure and reopening. All observations still require one matching face. It uses the existing local models with WebGL, a same-origin single-threaded TensorFlow.js 4.22.0 WASM fallback, or plain CPU. No microphone or external audio service is used. The in-browser tests use simulated motion and a separate real-model fixture. Test the front camera, sound and silent mode on the physical iPad before staff use.

Run `node tests/moaFaceMotion.mjs`, `node tests/moaPilotDatabase.mjs`, `node tests/punchStationTest.mjs`, `npm run build` and `node tests/moaStationBrowser.mjs`. The browser tests use isolated fake RPCs and the model vendor’s test fixture.

## Badge and PIN clock

The dedicated public entry point does not mount HRIS Auth/Settings providers. Its RPC client always uses the anonymous project role and an expiring device capability, never the employee's HRIS session. Only explicitly paired active devices may submit. HR can revoke via Attendance Devices or rotate pairing. No employee credentials are provisioned automatically.

## Samsung Tab A9 / A9+ and ACS ACR1552U

Configure ACR1552U **keyboard emulation**, alphanumeric UID output, terminating Enter, using ACS's Windows configuration utility before connecting through compatible USB OTG. ACS documents keyboard mode and Android support at https://www.acs.com.hk/en/products/575/. Raw PC/SC mode is not implemented by this web app. Physical reader, OTG, concurrent charging and tablet browser testing are still required. UID badges are cloneable identifiers, not cryptographic proof of identity. Badge possession plus disclosed audit photo is the requested workflow; employee-ID + PIN is the online fallback.

## Photo and evidence safeguards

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
