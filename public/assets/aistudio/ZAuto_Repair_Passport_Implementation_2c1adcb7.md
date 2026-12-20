# Z Auto — Phase 7: Digital Repair Passport & Repeat Complaint Intelligence

**Implementation plan and sequential copy-paste prompts for Google AI Studio**

**Scope:** Enhancement of the existing functional MVP, not a replacement application or a third innovation.

**AI Studio execution instruction:** Read this entire document as context. Do not execute all three implementation prompts at once. Wait for the user to explicitly request Prompt 7A, 7B or 7C, then perform only that phase.

## 1. Objective and practical business scenario

Seetha's 2020 Hyundai i20 was repaired for an AC complaint in Chennai, independently QC-approved, billed and delivered as JOB-2026-0001. One week later, she returns saying the AC problem has not been resolved.

The service advisor should be able to find the vehicle, open its previous delivered job, show a structured service record with real evidence, and open a new booking linked to that job. The new technician should be able to investigate the current complaint alongside the original findings. A manager should decide, using documented findings, whether it is a repeat fault associated with the earlier repair, a different fault, or still inconclusive.

**The original repair evidence is evidence of what was recorded and checked at delivery, not proof that the repair cannot subsequently fail.** Do not automatically reject a customer's complaint because previous QC passed.

This creates two tangible improvements:

- **Innovation 2: Digital Repair Proof & Intelligent Quality Verification** — the Digital Repair Passport makes the original repair, accepted evidence and approvals useful for customer communication after delivery.
- **Innovation 1: Workshop Collective Repair Intelligence** — a confirmed repeat repair causes the previous knowledge case to be excluded from future recommendations until an authorized review. The previous record remains available for accountability.

No claims of proven industry-first novelty, actual production deployment or real mechanical certification. The existing demonstration records remain synthetic.

## 2. Locked scope and constraints

Continue the existing Z Auto application in the current AI Studio project. Preserve its original professional navy/blue interface, route structure, roles, backend and data. Do not build a separate app, recreate the current screens, add a new voice module, or rewrite the existing schema unnecessarily.

Use the already installed React/TypeScript/Vite and Node/Express/TypeScript stack, persistent JSON single-writer store, private evidence storage, Zod validation, existing BGE-small retrieval, Jimp, ZXing and Tesseract.js. No mandatory Gemini API, additional AI model, paid API, cloud database or payment gateway. No new dependency unless genuinely necessary and verified with the project's actual runtime. No external data or photo search is needed for this upgrade.

Retain actual backend RBAC/branch isolation, demo role switching, optimistic concurrency, security guards, evidence hashing, releases and publication hooks. All data displayed must originate from existing persisted records or a new real user action. Do not fabricate measurements, photos, sample customer outcomes, scores, timeline timestamps or QC signatures.

Keep old seed/archive cases distinct from newly delivered demo-workshop records. A missing field must display "Not recorded", not an invented value. Preserve provenance and clearly label synthetic content without cluttering every screen.

### Protect current work FIRST

- Before sending any edit prompt, sign in as admin.demo, open Demo Utilities, download a complete backup bundle and save it outside the AI Studio container. Check it actually contains the delivered JOB-2026-0001 and its evidence, not just the seeded archive. Export the project source ZIP too.
- AI Studio must inspect the current DATA_DIR, code, existing routes and schema, record real counts/identifiers, verify the backup and preserve it. The live job is reported delivered; confirm from stored state rather than assuming the screenshot is the current state.
- Use a separate temporary DATA_DIR for automated tests and demonstration rehearsals that change data. Never reset, reseed over, truncate or create dummy replacement records in the user's active store.
- The hosted preview filesystem can disappear on container rebuild; local restarts and hosted redeployments are different. Do not promise cloud persistence. Refresh/resume after each phase, compare counts/IDs and download a fresh verified backup at the end. Restore only from a known-good bundle with user confirmation and a pre-restore safety copy.

## 3. End-to-end business workflow

Keep the original booking-to-delivery sequence unchanged:

Booking / Check-in → Initial inspection → Job card → Diagnosis & Intelligence → Estimate → Customer approval → Technician & bay assignment → Parts allocation or explicit no-parts confirmation → Repair → Evidence verification → Independent QC → Billing & payment → Vehicle delivery → Feedback / follow-up.

Add two natural entry points, not two disconnected modules:

**At delivery and afterwards:** Vehicle delivered → Open Repair Passport → Show customer report and real historical evidence.

**If the vehicle returns:** Find customer or vehicle → Service history → Choose prior delivered job → Create linked follow-up booking → Normal check-in/inspection → New job card → Compare previous vs new complaint and investigation → Manager's repeat assessment → Existing estimate/approval/repair/QC/payment/delivery workflow. The new job must follow the existing state machine; no stage skipping.

For ordinary new bookings with no prior delivered job, nothing changes.

### Decision logic

| Situation | Required behavior |
|---|---|
| Customer asks about past service | Read-only previous job and customer-friendly report; no mutation |
| Customer returns with a complaint | Create a fresh booking linked to the previous delivered job on the same vehicle; keep the original delivered job unchanged |
| Similar wording but no confirmed cause | Mark relationship inconclusive/pending assessment; no automatic repeat flag or conclusion |
| Manager confirms recurrence associated with previous repair | Record investigation, reason, actor, timestamp and prior/new job links; invoke existing repeat exclusion safely |
| Manager confirms unrelated fault | Record reason and close assessment; do not exclude prior knowledge case |
| Diagnosis not yet conclusive | Allow continued investigation; show clear pending state; do not claim a decision was made |
| Repeat case flagged | Keep historical job, passport, original QC, evidence and audit history accessible with current review indicator; omit the flagged case from similarity retrieval |
| Subsequent repair delivered and independently QC-approved | Use existing publication path to create one new knowledge case from the new job, if eligible and actual indexing succeeds. Do not automatically restore old flagged case. |
| Old case needs reinstatement | Only use an explicit, already-supported authorized re-verification/review flow with documented reason and QC rules, if available; otherwise retain UNDER_REVIEW. Do not introduce automatic reinstatement. |

Do not infer liability, promise warranty coverage, waive charges, or automatically classify a repeat repair from a similarity score. Any estimate, payment, and release still follow normal workflow.

## 4. Screen and interaction design

### A. Vehicle Service History — Customers & Vehicles

Add an obvious "Service History" action on the existing authorized vehicle record. Search/filter by actual registration or customer; use stable vehicle IDs to resolve the relationship rather than matching text alone.

- Vehicle summary: make/model/year/engine/fuel, registration, customer and available odometer.
- Chronological delivered-job list: date, job card, branch, complaint/service, repair outcome, invoice amount, QC status at delivery, present follow-up/review status.
- Primary action per delivered job: **View Repair Passport**.
- Secondary action: **New Follow-up Booking**, only for authorized booking users. Preserve current vehicle/job context and prefill the new booking's vehicle association and previous-job link; complaint is a new editable field, not a copied diagnosis.
- Keep existing regular New Booking action. Avoid duplicate submission. Show meaningful empty state for new vehicles.
- Respect branch access. The customer-facing passport is not a cross-branch knowledge search. A Chennai-only user must not gain access to another branch's personal job history merely because anonymous cases are shared. Existing manager scope can cover both branches.

### B. Digital Repair Passport — linked from delivered job and vehicle history

Add **View Repair Passport** to the current Billing & Delivery tab after delivery, and from Service History. It should open the same read-only report component.

Professional report-first layout; on desktop use two columns and compact cards; on narrow screens stack in reading order.

1. Header: Z Auto, Repair Passport, job number, vehicle/registration, customer, branch, delivery date, delivered status. Include small provenance marker for demo records.
2. Summary strip: accepted mandatory proof count from the actual approved snapshot (label denominator clearly), QC at delivery, total paid, current follow-up indicator.
3. Original complaint and intake: customer complaint, reported conditions, odometer and inspection observations if stored.
4. Diagnosis & repair details: structured symptoms, actual DTCs, diagnostic tests with recorded values/units, ruled-out causes, confirmed cause and findings where recorded; approved estimate version; task-level work performed, linked parts issued/consumed when recorded, technician and completion time.
5. **Evidence gallery grouped by repair task**: accepted proof linked to the correct task/estimate and delivery QC snapshot; authentic persisted previews for image/report evidence, material issue/part-code reconciliation, technician confirmation, recorded validation checks and timestamps. Display recorded Jimp/OCR/barcode results with their correct meaning; no object recognition or diagnostic confidence that wasn't implemented.
6. Independent QC: actual inspector identity or appropriate display name, physical-inspection attestation, decision, recorded notes, approval time; distinguish original approval from any later repeat review. Include an authenticated staff-only expandable audit/evidence attempt history to inspect rejected or superseded attempts, clearly labelled as such. Do not present them as accepted proof.
7. Billing & handover: approved estimate/invoice line items, amount settled, payment mode labelled demo, delivery timestamp. Never expose internal session secrets, tokens, hash storage paths or private financial identifiers in customer output.
8. Follow-up: list actual subsequent linked bookings/jobs and documented assessment status, if authorized. No automatic claim that the vehicle remains defect-free.
9. Two actions: **Preview Customer Report / Print or Save PDF** and **New Follow-up Booking**. Use customer-safe print styling and an explicit preview. Staff may choose which authorized accepted images/reports are suitable for sharing after reviewing for private data. Do not include raw rejected attempts, internal audit notes, unrelated records, confidential technician comments, other customer data, or historical knowledge cases in the customer copy. No public file URLs; no anonymous customer login or email integration.

Use existing actual evidence file serving if it supports role/branch/job authorization. Otherwise implement a narrow authenticated evidence read route that resolves file IDs server-side, verifies association and integrity using the existing storage layer, prevents path traversal, and returns safe image content with correct content type. Do not put DATA_DIR under static hosting. If a file referenced by the delivered snapshot is missing, invalid, or tampered, show "Evidence unavailable / integrity check failed" rather than a placeholder that looks genuine; maintain the delivered history and flag report completeness. Do not silently change past QC/delivery history.

**Printable output:** Use a proper print-friendly report with actual text and loaded authorized image previews; hide app shell, buttons and staff-only information. Browser Print → Save as PDF is sufficient and avoids adding dependencies. If the project already has a working PDF generator, it may use it instead, but do not show a nonfunctional Download PDF control. Test multipage wrapping/page breaks, readable headers, and images; wait for previews before enabling export. Show a clear error if evidence fails to load and allow a clearly incomplete report, never a misleading complete one.

### C. Repeat Complaint Comparison — inside new job Diagnosis & Intelligence

Show a small contextual panel **Previous Repair Reference** only for jobs linked to a historical delivered job, with button **Compare Repairs** and link to original passport for authorized staff.

Two side-by-side columns:

| Previous delivery (read-only) | Current return (persisted actual current data) |
|---|---|
| Prior job number, completed date, branch | New job number, booking/inspection date, branch |
| Original complaint, symptoms and operating conditions | New complaint, symptoms and operating conditions |
| Prior diagnosis, tested values and units, confirmed cause | Current tests, measured results, suspected/confirmed cause |
| Prior approved tasks, actual repair and parts | Current investigation and subsequently approved work |
| Original evidence and QC decision | New evidence and current QC status |
| Current review state of old case | Current manager repeat assessment |

The panel is a human decision aid, not an AI diagnosis. Highlight only real differences such as different recorded complaint, DTC or cause. Compare numeric readings only when the test and unit match; unknown or non-comparable values must be clearly indicated. No generated risk or blame scores.

Reuse the current diagnosis form and current work logs; no double entry. Add a manager assessment action available only when backend requirements are met:

- Outcome: **Confirmed repeat repair / Different fault / Inconclusive**.
- Documented reason and associated current investigation reference (not merely similarity).
- Show impact preview: "Confirming a repeat repair will remove the previous case from matching recommendations. Original service records remain accessible."
- Reuse the existing manager-only repeat endpoint and knowledge flag implementation. If additional outcomes/notes need persistence, add minimally to existing follow-up/assessment records using backwards-compatible validation and genuine audit events. Default to unassessed for old records; do not fabricate previous decisions. A booking link alone never changes eligibility.
- On confirmed repeat, show which exact case was flagged. If no associated published case exists or it is already under review, show that actual state and preserve the assessment. No fake count decrement or duplicate case/log event on double-click. Keep active job and tab during demo role switches.
- Display the existing Repair Knowledge case status and source job link (only for staff authorized to see source job details). The de-identified cross-branch retrieval response must remain free of customer PII, private evidence links, personal vehicle registration and payment data.

## 5. Sequential implementation prompts

Paste one section at a time into the same existing AI Studio project. Attach this file as context if possible. Stop after each prompt, review its actual results and backup/verify state before proceeding. Prompts deliberately avoid prescribing imaginary functions or endpoints; inspect the real code and use existing contracts.

### Prompt 7A — Data protection, service history and Repair Passport

> Continue my existing Z Auto application, using sections 1–4 of ZAuto_Repair_Passport_Implementation.md as the specification. Implement Phase 7A ONLY. Do not rebuild, redesign the application from scratch, reset the store, delete previous records or change the underlying booking-to-delivery workflow. Keep Phase 1–6 and later diagnosis/QC improvements working.
>
> First inspect the actual code, current persistent state, existing backup/restore implementation, delivery snapshots, diagnosis/task/evidence data, evidence serving routes, role permissions and current job UI. Report confirmed live counts/IDs/stages and backup integrity; verify the in-container backup content and obtain my confirmation that a recoverable full backup has been downloaded outside the container before editing. If unavailable, stop and ask me to download one. Use isolated copied/test DATA_DIR for all mutating tests. Preserve JOB-2026-0001 and every existing record/evidence file; never create replacement dummy data.
>
> Build authorized vehicle Service History and a shared read-only Digital Repair Passport reachable from a delivered job and the vehicle history. Implement the actual data assembly, evidence association, private authorized image preview, integrity/missing-file status and customer-safe printable report with working Print/Save PDF behavior as specified. Derive all content and counts from real records and the approved/delivery-linked snapshot; distinguish original QC and current follow-up state. If older delivered jobs lack a complete snapshot, disclose unavailable fields rather than backfilling fabricated historical values. If a snapshot enhancement is necessary for future deliveries, make it versioned/backwards-compatible, preserve release gates and do not rewrite existing delivery facts. No new external AI, paid services, role bypass, or public evidence access.
>
> Use original Z Auto visual identity with readable typography, compact two-column report, evidence thumbnails, status chips and clear navigation. Add loading, empty, error, unauthorized and retry states. Leave existing actions intact. Only implement the history/passport/report in this phase; the New Follow-up Booking action may use the already working linked booking path if verified; otherwise defer it to 7B and do not show an inert button.
>
> Run typecheck, build, existing regression suite and applicable tests P01–P06 and P12–P14 in section 6 using an isolated store. Verify actual browser interaction and print preview where tooling permits. Do not claim a visual test if not run. Report files changed, commands/exits, PASS/FAIL/NOT RUN, any missing data, current live data integrity and manual click path. Stop after 7A.

### Prompt 7B — Repeat complaint comparison and verified knowledge correction

> Continue the existing Z Auto application after verified Phase 7A. Implement Phase 7B ONLY, using sections 1–4 of ZAuto_Repair_Passport_Implementation.md. Inspect real booking repeatOfJobId, job creation, feedback, manager confirm-repeat, knowledge eligibility and index logic. Reuse existing services/authorization, not a duplicate workflow or database. Preserve the current state/data/evidence and take a verified pre-edit backup before mutations. All tests use temporary DATA_DIR.
>
> Connect New Follow-up Booking from the original delivered passport and vehicle history to the existing booking form. Prefill authorized vehicle/customer scope and linked previous delivered job; require a fresh complaint, preserve scheduled/walk-in behavior, server-validate same tenant, same vehicle, authorized branch access and delivered prior job. Reject mismatches, invalid IDs or spoofed links. A new booking and subsequent job must have fresh IDs, leave the old job unchanged and follow ordinary check-in/inspection/estimate/approval/assignment/parts/repair/QC/billing/delivery stages.
>
> In linked new jobs, integrate Previous Repair Reference/Compare Repairs into Diagnosis & Intelligence, using stored observations/readings, previous approved tasks, evidence and QC versus current stored fields. Make old data read-only. No duplicate diagnosis entry; no invented measurements or automatic blame. Show pending/unassessed by default, and explicit manager-only documented outcome Confirmed repeat repair, Different fault, or Inconclusive. Validate the actor, linked prior/new job, investigation evidence/notes, revision and existing state requirements server-side. Reuse the existing confirm-repeat/knowledge exclusion hook; ensure the old published case becomes UNDER_REVIEW and ineligible immediately only for confirmed repeat. Preserve original delivery, evidence, QC history and audit. Persist assessment and links idempotently; don't automatically reinstate a flagged case on later successful repair. For conflicting/revised assessments, preserve prior audit trail and require authorized review; do not silently unflag an old case. No fake results. Keep de-identified cross-branch retrieval separate from identifiable service history.
>
> Add actual follow-up status/links to the passport and retain previous case status/history in Repair Knowledge. Keep demo contextual role switching seamless and authorized, preserving job/tab. Ensure backend release gates are unchanged. Verify publication of later delivered jobs remains actual BGE indexing and handles failure/retry truthfully.
>
> Run typecheck, build, existing regression suite plus P07–P14. Test a real linked repeat scenario against an isolated copy; prove flagged case absent from actual similarity results (not hidden client-side). Test unrelated/inconclusive outcomes on separate fixtures. Report actual changes/tests, browser checks if possible, data preservation and click sequence; no claimed pass without execution. Stop after 7B.

### Prompt 7C — Final smoke tests and presentation readiness

> Perform Phase 7C ONLY. No new functionality. Verify the current project, all existing Phase 1–6 functionality and the Phase 7 feature set against the tests in section 6. Use isolated test data and preserve every live customer/job/evidence record. Run build/typecheck/tests, live preview health, actual browser checks at 1440px desktop and a smaller viewport if possible, print preview/Save PDF, role switches, persistence on same DATA_DIR restart, backup/restore on disposable data, and end-to-end real retrieval before and after confirmed repeat. Fix only proven defects. If the preview browser/download/printing tooling is unavailable, mark NOT RUN with manual checks instead of claiming success. Do not bypass validation, fabricate test evidence or hide failures.
>
> Return a concise final verification table P01–P14 plus regressions, actual test commands/results, screenshots only if genuinely captured, and the exact user-facing click path for the five-minute demo in section 7. Confirm live state counts, source job, accepted evidence hashes and restore capability without overwriting current data. Document synthetic data, print-to-PDF, single-node storage, and container reset limitations. Export source ZIP and instruct me to download a final verified full backup as admin. Stop.

## 6. Acceptance tests — require observed results

| ID | Test | Expected behavior |
|---|---|---|
| P01 | Open delivered job and vehicle history | Correct persisted prior job appears in both entry points; passport is same data |
| P02 | Passport with existing completed job | Actual approved version, work notes, evidence, QC, invoice, payment and delivery match backend; no fabricated data for missing fields |
| P03 | Evidence gallery | Accepted stored file actually loads; correct job/task association and metrics; historical rejected attempts distinguishable and staff-only |
| P04 | Missing/tampered evidence on disposable copy | Visible unavailable/integrity-failed state; no fake accepted photo; past delivery audit preserved; customer report identifies missing proof |
| P05 | Authorization | Anonymous request rejected; unauthorized job/branch/file ID rejected; authorized role works; no static/private path exposure; tenant isolation retained |
| P06 | Customer preview and print | Actual content and chosen authorized evidence render, no unrelated PII/internal notes; controls hidden; legible PDF/print output; manual test recorded if automation unavailable |
| P07 | Create linked follow-up | New distinct booking/job IDs; same vehicle and valid delivered prior job association persisted; old job untouched; wrong vehicle/branch/tenant/non-delivered links rejected |
| P08 | Comparison | Previous and current data genuinely loaded; current complaint editable only through normal authorized form; different test units handled; absent data clearly marked |
| P09 | Manager decision | Technician/advisor cannot confirm repeat through API; manager records reason/actor/timestamp after investigation; pending/unrelated do not change eligibility; stale revision and replay handled |
| P10 | Real knowledge correction | Identify actually indexed old case, retrieve it in a compatible pre-test query if possible; confirm recurrence; verify case UNDER_REVIEW/ineligible in persistent store and absent in actual retrieval with the same query; original history still accessible. If it wasn't originally returned in top 3, use a controlled isolated compatible fixture and report pre-test ranking rather than inventing results. |
| P11 | Subsequent delivery | New job cannot skip gates; valid independently QC-approved and settled new job can deliver/publish once; old case remains excluded; embedding failure shown and recoverable, no fabricated success |
| P12 | Persistence / backup | On disposable copy, restart with same DATA_DIR; linked jobs, assessment and evidence survive; verify valid full backup restore with evidence hashes; corrupt backup rejected |
| P13 | Regression | Existing seed, login, RBAC, booking, parts/no-parts, diagnosis, real BGE/photo/OCR/QR, QC/rework, billing, release, repeat, navigation, and role switch tests remain passing |
| P14 | Usability | Delivered job → passport → follow-up → new job comparison → manager decision navigable without losing context; no dead controls/clipping; actual browser and print checks, or explicitly NOT RUN |

Evidence of success: actual test names, commands/exits, counts, persisted identifiers and HTTP results where applicable. Do not confuse passing source typecheck with live UI verification. Never use static frontend results or skip tests to make the report green.

## 7. Five-minute TL demonstration

Prepare the already delivered Seetha job as the starting point and keep its full backup ready. Rehearse the return investigation on an isolated copy or a clearly labelled authorized demo job. Do not claim any simulated repair or customer event is real.

1. **0:00–0:50 — Show original proof.** Customers & Vehicles → Seetha's vehicle → Service History → JOB-2026-0001 → View Repair Passport. Show earlier complaint, recorded diagnosis, actual accepted photo/report, task and independent QC history, paid invoice and delivery. Preview the customer-facing report.
2. **0:50–1:30 — Customer return.** Assume Seetha reports a recurrence next week for the scenario. New Follow-up Booking → enter fresh complaint, e.g., "Weak AC airflow again, especially at higher blower settings." Preserve the previous job link; use actual current demo system date, not a fake timestamp.
3. **1:30–2:30 — Investigate.** Existing check-in and inspection → create new job → Diagnosis & Intelligence → Compare Repairs. Show old versus new observations and record hypothetical investigation clearly as synthetic demo. Reviewer must independently confirm recurrence; similar wording alone does not justify it.
4. **2:30–3:30 — Correct knowledge.** Switch to Workshop Manager. Record a confirmed repeat assessment with supporting demo findings/reason. Show the actual case status/eligibility transition and original passport still intact.
5. **3:30–4:30 — Show real effect.** Use a compatible authorized test job/query, or existing job's matching panel if valid, to demonstrate the old case appeared before the flag if actually returned and is excluded afterwards. Show actual search results; do not force the prior case into Top 3 or manipulate scores. Keep a pre-rehearsal screenshot/test log if necessary. If no matching case was originally returned, show the backend exclusion and use the tested controlled fixture from P10 instead.
6. **4:30–5:00 — Close.** Explain that after the new repair is completed through normal QC/billing/delivery, the new verified experience can join the knowledge base. Demonstrate publication if pre-rehearsed; do not rush or skip the workflow to fit five minutes.

For a single uninterrupted presentation, prepare the second job in advance or show the linked booking creation then open a prepared, clearly labelled rehearsal job. Do not overwrite the already delivered live job or complete physical inspection attestations for an actual vehicle without performing the inspection.

## 8. Presentation closing statement

"Our existing solution prevents a vehicle from being released without verified repair documentation and independent QC. We have extended this into a Digital Repair Passport, so a customer can revisit what work was actually documented at delivery. If the vehicle returns with a complaint, the workshop compares the previous repair with the current investigation. Once a manager confirms a repeat failure, the earlier repair case is withdrawn from collective recommendations until reviewed, while its evidence remains archived. This makes both innovations a connected quality-improvement loop, not just a photo upload screen or a static repair search."

**Success criteria:** a genuinely usable existing workflow, real traceable evidence, customer-safe service records, clear repeat investigation and real server-enforced knowledge exclusion. No extra module or speculative AI needed.
