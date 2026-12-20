# Acceptance and regression test plan
**Status at Phase 0: ALL TESTS NOT RUN.** This is a test specification, not a passed report. Use a separate temporary DATA_DIR in tests. Record command, expected vs actual, timestamp and screenshot/log evidence. P0 is mandatory for submission; P1 is useful polish. Use demo data only. Repeat applicable tests after every fix.

| ID | Priority | Action | Expected result |
|---|---|---|---|
| T01 | P0 | Run dependency install/build/typecheck in AI Studio and exported local Node runtime | No build/type errors; versions/commands recorded |
| T02 | P0 | Write an actual record then stop/start server with same DATA_DIR | Record and ID survive restart; no reset |
| T03 | P0 | Load seed twice | Same IDs/count; no duplicate cases or overwrites of new user records |
| T04 | P0 | Valid/invalid credentials; unauthenticated request and forged role body | Valid login works; invalid blocked; 401/403; no role escalation |
| T05 | P0 | Real BGE inference for two different texts | Finite normalized 384-d vectors, not equal/hardcoded; model ID reported |
| T06 | P0 | Actual Jimp decode, ZXing known QR and Tesseract known image text | Real dimensions, decoded code, extracted text; no assumed results |
| T07 | P0 | Create new customer and vehicle; edit; refresh | New unique IDs and updated records remain |
| T08 | P0 | Create booking then check-in, inspection, job card | Original workflow order, linked same vehicle/customer, new job ID |
| T09 | P0 | Walk-in creates booking | Same normal workflow; no stage skipping |
| T10 | P0 | Create job without mandatory data or duplicate registration | Clear validation; no partial invalid record |
| T11 | P0 | Call assignment/start directly before approval | Server 409, no state change |
| T12 | P0 | Estimate -> decline -> revise -> approve | Correct revision and audit; current version approved |
| T13 | P0 | Assign technician/bay from wrong branch or unauthorized role | Server rejects; correct role/branch passes |
| T14 | P0 | Reserve/issue stock, double-submit same request, insufficient stock | Stock correctly changes once; no negative quantity; insufficient stock blocked |
| T15 | P0 | Edit two requests against same job revision; restart | Stale edit fails 409, no lost updates, new job persists |
| T16 | P0 | Index complete seed dataset | All eligible seed cases indexed; noneligible kept but excluded; real vector metadata |
| T17 | P0 | New Hyundai i20 2020, 1.2L Petrol, Petrol; complaint "Air conditioner blows warm air and barely cools the cabin" | Top <=3 related verified i20 AC cases; score computed, not fixed; confirm manually from data |
| T18 | P0 | Equivalent complaint paraphrase | At least one relevant AC case appears; record actual rankings; do not assert exact rank beforehand |
| T19 | P0 | Same complaint for incompatible make/model/engine or year | Incompatible cases excluded; no misleading fallback |
| T20 | P0 | Unknown vehicle/irrelevant complaint, empty complaint | No matches or validation message; no fictional recommendation |
| T21 | P0 | Seed cases marked QC_FAILED or UNDER_REVIEW | Never returned as eligible |
| T22 | P0 | Stop model or force inference error | Visible error/retry, no hardcoded search or fake progress |
| T23 | P1 | Open result details and cross-branch case; verify tenant access | Real stored details, branch/QC provenance, no customer PII; unauthorized tenant excluded |
| T24 | P0 | Approve job with AC_SYSTEM_REPAIR and OIL_FILTER_REPLACEMENT | Exact template snapshot generated, no extra irrelevant checks; revised estimate invalidates old QC |
| T25 | P0 | Upload valid JPG/PNG and inspect actual measured metrics | Results computed, file persisted and reviewable |
| T26 | P0 | Upload blurred, dark, undersized, invalid extension/magic, oversized or malicious path input | Reject/require retake with reason; no public storage |
| T27 | P0 | Upload known QR encoding allocated SKU (e.g. DEMO-FILTER-I20-A) | Decode actual code, match allocated SKU; label fixture |
| T28 | P0 | Upload wrong SKU or unreadable QR | Fail, no override by typing correct SKU |
| T29 | P0 | Upload synthetically generated clear OCR image with JOB: current displayNumber, TASK: AC_SYSTEM_REPAIR, RESULT: PASS | Actual extracted fields match and confidence meets threshold; otherwise review/retry |
| T30 | P0 | Upload report for other job/task, FAIL or low confidence | Evidence fails or requires review; cannot pass gate |
| T31 | P0 | Try attaching evidence to different job or role not authorized | Server rejects; no cross-job attachment |
| T32 | P0 | Mark repair task complete with missing proof then request QC approval | QC not approved; list missing requirements |
| T33 | P0 | Technician attempts to QC approve own repair; QC reviewer rejects then rework | 403 for technician; rejection recorded, subsequent rework and new evidence supported |
| T34 | P0 | Modify stored bytes or remove file; replace evidence after QC before invoice | Hash mismatch/missing detected; stale QC revoked; new approval necessary |
| T35 | P0 | Try approving all with actual valid data by distinct QC staff | QC succeeds only on current tasks and evidence, physical review attestation and notes persisted |
| T36 | P0 | Invoice before QC and payment with old estimate or invalid total | Reject; no billing bypass |
| T37 | P0 | Generate invoice after QC and record manual demo payment | Correct integer totals and status, no payment gateway |
| T38 | P0 | POST /release directly without QC/payment or with tampered/missing evidence | HTTP 409 with blocker reasons, no delivery or eligible case |
| T39 | P0 | Complete full valid path and release | Delivered exactly once, audit recorded, release state persists |
| T40 | P0 | Re-send release, index publication retry | No double invoice/delivery/knowledge case; sourceJobId unique |
| T41 | P0 | Search another new job with same specs and similar complaint after real case indexed | Newly logged verified case retrievable; confirm by sourceJobId and actual index metadata |
| T42 | P0 | New repeat complaint for same vehicle, manager confirms repeat link | Earlier case under review/excluded immediately; history intact |
| T43 | P1 | Submit follow-up and check dashboard | Feedback persists, live counts match records |
| T44 | P0 | Export source, install locally, restore state/evidence backup in disposable folder | App starts and retrieved cases/evidence remain accessible; no secret in archive |
| T45 | P0 | Kill/restart process after accepted evidence / paid stage | Files and state remain coherent, no orphan accepted state, no auto seed overwrite |
| T46 | P0 | Verify all enabled P0 buttons and negative error states on desktop | Real operations, loading disabled during submit, error and retry; no broken routes |
| T47 | P0 | Check API permissions, role forged, path traversal, invalid upload and CSRF attempts | Denied without exposing data or corrupting state |
| T48 | P0 | Rehearse full live demo in clean state on laptop | Both innovations executed using new job with real handlers, no canned search/evidence success |
| T49 | P1 | Resize viewport and test readable tables, labels, empty states | App usable at presentation resolution without clipping |

## Fixture and test input rules
- Use only synthetic workshop records and test images. Generate QR images containing exact demo SKUs. Test an unreadable/wrong one too. For reports, use black text on white 1200x800 PNG; explicit SYNTHETIC DEMO label, JOB, TASK and RESULT fields, no invented OEM readings. Generate matching and mismatched reports dynamically from current job. Check actual OCR confidence and adjust image quality, not expected output.
- A clear image can be a synthetic high-contrast test picture; label it as such. For image validation create blurred/dark and undersized variants; don't pass synthetic fixtures off as actual repair photographs. Thresholds in master are initial heuristics; calibrate and record them against fixture data, not a physical repair standard.
- Use the dataset's documented vehicle values in T17. Confirm retrieved candidates with their original IDs and source; don't demand a fabricated fixed ordering.
- For publication test use a second new job with same complaint and vehicle config; if newly indexed case is not among top three due to ties, inspect ranked candidate set and run a query using the uniquely documented new complaint. Verify actual retrieval path and eligibility, not just list presence.
- Tests can simulate human QC and manual payment only because this is a synthetic MVP. Verification software never independently certifies mechanical safety.

## Test report template
| ID | Status PASS / FAIL / NOT RUN | Observed result | Evidence / command | Issue |
|---|---|---|---|---|
| T01 | NOT RUN | | | |
Repeat for all tests. All P0 passed must mean actual tests, not assumptions. Report any missing runtime capability honestly. A screenshot of attractive UI is not proof of working logic.
