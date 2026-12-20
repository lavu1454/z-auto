# Z Auto — Automotive Workshop Management
## Master implementation specification | Functional MVP | v1.0
**Prepared:** 18 December 2026 | **Target completion:** Saturday, 19 December 2026 | **Submission:** Monday, 21 December 2026

This document is the source of truth. Build in Google AI Studio, following phases.md in order. The goal is a functioning, innovation-focused standalone web app that demonstrates how the two innovations would integrate into an existing workshop management system. No company source code or API access has been provided; do not claim actual integration with MotorWorld or deployment in a workshop.

### 1. Scope lock
- Target independent multi-brand repair workshops with two illustrative branches, Chennai and Coimbatore.
- Innovation 1: Workshop Collective Repair Intelligence. Retrieve up to three relevant QC-verified historical cases across authorized branches, using actual embeddings and vehicle matching; publish newly verified repairs and withdraw repeated/unreliable cases from recommendations.
- Innovation 2: Digital Repair Proof & Intelligent Quality Verification. Generate repair-specific evidence requirements from approved tasks; actually validate uploaded images, decoded part codes and OCR reports; require human QC and enforce release at server level.
- OUT OF SCOPE: voice workflow agent, ANPR, RFID, 360-degree inspection, 3D digital twin, payments gateway, payroll, large procurement system, trained automotive object detector, OEM data integration, actual mechanical diagnosis/safety certification.
- Synthetic histories are allowed. Search results, evidence processing, CRUD, workflow changes and release decisions must be computed, never hardcoded or random. All synthetic/demo records carry a visible label.

### 2. Runtime and architecture decision
Google AI Studio Build mode supports full-stack web apps with React and Node.js/npm. Use this single application stack. Do not install Spring Boot, Python, FastAPI, PostgreSQL, pgvector, MinIO, Drools, OpenCV or YOLOX for this deadline. The architecture differs from the proposal's original stack but preserves its two innovation mechanisms.

| Layer | Selected tool | Why |
|---|---|---|
| Builder | Google AI Studio Build mode (web app) | Generate and iteratively test full-stack source |
| Frontend | React + TypeScript + Vite, CSS or MUI, Lucide icons | Clean original enterprise interface |
| Backend | Node.js + Express + TypeScript | REST endpoints, authorization, state transitions |
| Validation | Zod | Request and import schema validation |
| Persistent storage | Node fs, single-writer JSON store and private evidence directory | No DB subscription/native database setup; small local MVP |
| Embeddings | @huggingface/transformers, Xenova/bge-small-en-v1.5 (quantized ONNX if supported) | Real local feature extraction; no LLM API |
| Retrieval | JS cosine similarity + structured filtering | Ranking small historical dataset without vector DB |
| Image checks | Jimp (or tested JPEG/PNG pure-JS decoders + equivalent pixel algorithms) | Decode, dimensions, exposure, blur |
| Report OCR | tesseract.js, English worker | Actual extracted text; not generated values |
| QR / barcode | @zxing/library | Actual image decoding and inventory match |
| Rules | TypeScript functions, Zod, state machine | Deterministic evidence and release enforcement |
| File integrity | Node crypto SHA-256 | Recompute and compare stored bytes |
| Tests | Vitest or node:test, Supertest, browser smoke checks | Regression and endpoint acceptance |
| Backup | GitHub or exported ZIP; local data snapshot | Recovery independent of preview |

#### Important deployment limitation
Use AI Studio preview for incremental development, but the **authoritative Monday demonstration must also be runnable locally** from exported source on the user's laptop, with a writable DATA_DIR and a persistent folder. A hosted preview/Cloud Run instance may lose its local files after restart/redeployment or scale to multiple instances. Do NOT advertise its filesystem as durable cloud storage. Single process, single instance only for this JSON-store implementation. For remote multi-user production, migrate to a proper durable database and object storage later; do not use local demo architecture as production.

No paid API keys needed for app runtime. Initial npm/model/OCR asset downloads require connectivity, disk, and RAM; AI Studio generation quotas/hosting costs are separate. Cache assets locally and test local startup before submission. Do not assume external downloads are allowed inside AI Studio; Phase 1 checks them. If the Node runtime cannot load Transformers.js, try documented browser Web Worker inference for draft-only embeddings, then server-side local runtime for authoritative indexing/retrieval; do not silently downgrade to keyword search or mark semantic acceptance passed. If hosted preview limitations prevent execution, finish/test the exported Node app locally. If no true embeddings available, explicitly label search degraded and report Innovation 1 incomplete rather than pretending.

Firebase Firestore is a potential future remote persistence alternative, but is deliberately excluded to avoid auth/service-account/storage setup. Firebase Cloud Storage requires a Blaze billing plan. Do not enable billing without user approval.

#### Verified documentation (documentation-level compatibility, not installed/runtime tested)
- AI Studio Build: https://ai.google.dev/gemini-api/docs/aistudio-build-mode (React, Node/npm, export/publish)
- Transformers.js model: https://huggingface.co/Xenova/bge-small-en-v1.5 (384-dimensional embeddings, mean pooling and normalization)
- Transformers.js pipelines: https://huggingface.co/docs/transformers.js/en/api/pipelines
- Tesseract.js: https://github.com/naptha/tesseract.js (image OCR; no native PDF support)
- ZXing JS: https://github.com/zxing-js/library (image barcode decoder)
- Firebase storage FAQ: https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024
- Firebase Firestore billing: https://firebase.google.com/docs/firestore/pricing
As of preparation, these official docs support selected capabilities. No actual app or installed-package compatibility test has been performed. Pin versions in package-lock.json after smoke tests.

### 3. Main workshop workflow (must remain one connected journey)
Booking / Vehicle Check-in -> Initial Inspection -> Job Card Creation -> Diagnosis & Estimation [Innovation 1: Find Similar Repair Cases] -> Customer Approval -> Technician & Bay Allocation -> Spare Parts Allocation -> Repair & Servicing [Innovation 2: evidence required per task] -> Quality Check & Testing -> Billing & Payment -> Vehicle Delivery -> Feedback & Follow-up [Innovation 1: verified case publication and repeat complaint review].

Use one job record throughout. No reentering vehicle/customer data or copying records between modules. Branch, customer, vehicle, job and task IDs remain consistent. Show a progress rail and next action on job detail; each stage can be opened for read-only history. Same job card becomes the downstream reference for every operation.

| State | Gate for next state |
|---|---|
| BOOKED | Check-in confirms vehicle/customer or creates them; walk-in creates booking automatically |
| CHECKED_IN | Initial condition/complaint captured |
| INSPECTED | Create a unique job card and persist it |
| JOB_CREATED | Record diagnosis findings; estimate with selected tasks, parts/labour, prices |
| ESTIMATED | Record customer acceptance of current estimate version (decline -> retain history and revise or cancel) |
| APPROVED | Allocate authorized technician and bay |
| ASSIGNED | Reserve required in-stock parts atomically, or explicitly mark no parts needed |
| PARTS_READY | Start repair |
| IN_REPAIR | Record actual task work; attach requirements generated from approved tasks |
| QC_PENDING | All repair tasks recorded; mandatory non-QC evidence validated before submission |
| QC_REWORK | Record rejection; return to IN_REPAIR; retain prior evidence/audit |
| QC_PASSED | Authorized QC passes active version only after validated required evidence and human checks |
| BILLED | Generate invoice once from approved estimate, record demo manual payment (no payment gateway) |
| PAID | Server re-evaluates release gate, writes delivery and knowledge record in one transaction-equivalent |
| DELIVERED | Record feedback and follow-up; repeat complaint can flag earlier repair case |
| CLOSED | Read-only; create new job for further service |
| CANCELLED | Only before paid/delivered, authorized cancellation; release reserved stock atomically |

Additional work discovered after approval: require a revised estimate + renewed customer approval; create/revise requirements, invalidate previous QC, preserve old evidence and audit, return to ESTIMATED. Never silently add charges or pass QC after scope change. For the MVP, prohibit estimate changes after invoice creation (authorized void/rebilling is deferred). Nonmonetary display edits must not change a verified job. Reject stage jumps even if someone manually sends a REST request.

### 4. Professional original UI
Original Z Auto brand (not an exact copy of proprietary software). Consistent white/slate surfaces, navy sidebar, teal primary action, amber pending, red blocked; legible desktop layout with responsive narrower view.
Sidebar: Dashboard, Bookings, Job Cards, Customers & Vehicles, Parts & Stock, Repair Knowledge, Quality & Release, Settings / Demo Utilities. All navigable routes must work. Show live counts from stored data only. No fake analytics or decorative controls.
- Dashboard: current jobs, pending approval, QC pending, delivered; searchable active job table and New Booking.
- Job Cards: filters, search, new job, detail with stage timeline, tabs Overview / Diagnosis / Estimate / Parts & Repairs / Evidence & QC / Invoice & History. Next action determined by server.
- Innovation 1 panel INSIDE Diagnosis: vehicle make/model/year/engine variant/fuel, complaint, Find Similar Repair Cases, up to 3 ranked cards (case ID, branch, complaint, matching score, confirmed historical cause, QC state). Right-side case details with Repair History / Related Insights and repair summary. Show historical provenance and a warning that technician must confirm current fault. Empty, loading, model error, and no-compatible-case states.
- Innovation 2 panel INSIDE Parts & Repairs and Evidence & QC: job ID, approved tasks, required evidence rows, upload/camera optional, file preview, validation result/reason, actual extracted report text and barcode, QC action with reason; computed progress; release state with missing reasons. No checkbox to manually fake evidence validation. QC can reject, not silently override failed rules.
- Release screen: clear blockers and navigation back to affected task; no enabled Release button if blocked; backend checks regardless of UI.
- Demo utilities: seed import status, test fixture export, backup/export instructions. All SAMPLE labels persistent. Provide reset only for an explicit confirmed demo action, never on reload.

### 5. Persistence, identities, integrity
Use DATA_DIR (default ./data outside frontend assets); store state.json and evidence/ by generated UUID; backup state.json.bak. On first run initialize only if missing. No per-render or per-start seed overwrite. Version store schema, validate on read/import; on corruption fail visibly and offer backup restore, do not reset. One serialized write queue with revision checks, stage/role checks inside the queue; use temp file in same dir, fsync and atomic rename; return success after durable write. Store file first with bounded size and validated content; only then commit metadata. On failure clean orphan files or report them. Never expose paths as public static assets. Keep model cache outside state; persist embeddings with model ID, dimensions and text hash. Write backups after checkpoint and test process restart. Restrict access to local trusted demo; no real customer data.
- Seed local demo users for ADVISOR, MANAGER, TECHNICIAN, PARTS, QC, BILLING, ADMIN. Use server-side authenticated sessions, password hashing with Node crypto scrypt and random salt; opaque cookie HttpOnly, SameSite=Lax, Secure on HTTPS, expiry; session checks and CSRF/origin protection for mutations. Demo-only credentials documented in app README, not production. Never accept role from request body/localStorage or implement an unrestricted role switch. Authorization plus job branch/assignment check on each endpoint; ADMIN may view records but cannot bypass QC/release. Technician cannot self-approve QC; choose separate demo identities. Access to historical cases shared across authorized branches of same tenant only; strip customer identifiable data.
- Local demo roles can be signed in sequentially in separate tabs/profiles; do not share passwords outside demo. If using a single credentialed demo session with explicit role simulation instead, it is a labeled UX simulation, not actual RBAC and does not pass real authorization tests.

### 6. Canonical data model
All IDs server-generated UUID except immutable synthetic seed IDs; ISO UTC timestamps, branchId, created/updated actor IDs, revision. Money integer paise, no float totals.
- branches(id, name, tenantId); users(id, role, allowedBranchIds, passwordHash, salt, active).
- customers(id, name, demo contact optional, branchId); vehicles(id, customerId, registration, make, model, year, engineVariant, fuel, demo).
- bookings(id, customerId, vehicleId, branchId, appointmentAt, complaint, status, inspection, jobId).
- jobs(id, displayNumber, bookingId, branchId, vehicleId, complaint, dtc[], diagnosis, actualCause, repairSummary, stage, estimateVersion, estimate, assignedTechnicianId, bay, taskIds, approval, qcReviewId, invoiceId, deliveredAt, repeatOfJobId, revision, demo).
- tasks(id, jobId, repairType, description, requiredPartSku[], status, actualWork, templateVersion, approvedEstimateVersion).
- inventory(branchId, sku, description, availableQty, reservedQty, demo); reservations(id, jobId, taskId, sku, qty, state).
- repairCases(id, source, synthetic, provenance, branchId, vehicle, complaint, dtc, symptomTags, testsPerformed, rootCause, repairSummary, qualityStatus, repeatComplaint, completedAt, sourceJobId, eligibleForRetrieval, indexStatus, embeddingMetadata). Import fields match repair_cases.json. Keep historical seed source and newly logged demo-job cases distinct, even if both synthetic.
- evidenceTemplates supplied JSON; jobRequirements(id, jobId, taskId, requirementKey, type, templateVersion, estimateVersion, required, validationStatus).
- evidence(id, requirementId, jobId, taskId, version, storedFilename, sha256, detectedMime, byteSize, extractedText, decodedValue, metrics, validationStatus, reason, uploadedBy, uploadedAt, syntheticFixture). Append-only evidence attempts, active accepted evidence pointer per requirement; replacing evidence revokes previous QC.
- qcReviews(id, jobId, estimateVersion, evidenceSnapshotHashes, decision, physicalInspectionConfirmed, notes, reviewerId, reviewedAt).
- invoices(id, jobId, estimateVersion, totalPaise, paymentStatus, paymentReference, syntheticManualPayment); deliveries(id, jobId, releaseApprovalId, confirmation, timestamp).
- feedback(id, jobId, comment, repeatComplaint, previousJobId); auditLogs(id, actor, action, jobId, before/after stage, reason, timestamp, requestId).
- sessions held server-side, short-lived; no credentials or session tokens in frontend state backups.

### 7. Innovation 1 implementation
1. Import repair_cases.json idempotently by ID. Validate schema, normalize vehicle fields, preserve labels. Seed history is fictional, not OEM repair guidance. New job uses editable form and actual persistence.
2. On first index, load BGE-small model through Transformers.js using feature-extraction and mean pooling, normalize; store 384 finite numbers per complaint vector, model and text-hash version. Check dimensions from runtime, reject mismatched vectors. Cache single pipeline, index in bounded batches, expose progress; no fake vectors.
3. On Find Similar Repair Cases send job ID and current revision to backend, which reads current stored complaint and vehicle fields. Restrict to authorized tenant cases with eligibleForRetrieval=true, QC_PASSED, and not repeat-flagged. Hard filter normalized make+model+engineVariant+fuel; require model year within +/-2 years only for prototype scope; this is similarity filtering, NOT verified parts fitment. If year/engine unknown, ask user to supply or return no exact match; do not silently widen. DTC exact overlap, when available, is a secondary tie-breaker, not sole diagnosis.
4. Query embedding using same model and pooling as seed. Cosine = dot/(normA*normB); rank descending, DTC overlap as secondary tie-break, then stable ID tie-break. Set initial configurable minimum cosine threshold 0.55 as an unvalidated heuristic; calibrate using test cases, and explicitly label score as semantic similarity, NOT diagnosis probability. Return at most three matches; if below threshold return fewer/none. Report actual numeric score not invented percentage. Optional DTC badge if matched. Expose model status and source provenance. Never generate root causes using LLM; display actual stored case content.
5. Technician records actual tests and confirmed cause, not copied automatically. On delivery after valid QC, create one eligible case per source job (or per approved task only if designed consistently); use actual job complaint and verified repair summary, no personal customer data. Set indexStatus=PENDING until real embedding succeeds; then eligible. On index failure show retry; delivery still persists and knowledge is never falsely marked indexed. Idempotent publication. For repeat complaint: link new job with previous job on same vehicle, manager confirms likely recurrence, flag old case UNDER_REVIEW and remove from future retrieval immediately (retain history). Re-enable only after further QC review with reason, not automatically.
6. New approved case must appear in a future search if relevant; test dedicated same-vehicle complaint and sourceJobId.

### 8. Innovation 2 implementation
Use evidence_templates.json, versioned templates keyed by repair type. Defaults apply when approved estimate tasks created, not every service universally. Unknown repair type must use manual qualified template by ADMIN before approval or reject unsupported type. Approved task snapshot pins template version; changes invalidate QC. For each requirement validate type, job/task/estimate version, current role, and content server-side.

- MATERIAL_ISSUE: check actual issued/reserved inventory record belongs to task, SKU and positive quantity; upon allocation/issue decrement correct stock once only, no double decrement. Use demo inventory IDs, no actual fitment claims.
- TECHNICIAN_CONFIRMATION: authenticated assigned technician records work summary and timestamp. Not independent mechanical proof.
- IMAGE_QUALITY: decode JPEG/PNG only (magic bytes, max 5 MiB and max 12 megapixels; reject undecodable/oversized). Compute grayscale luminance mean and variance of Laplacian on a resized copy, record measured values. Demo default resolution >=640x480, brightness 35..220, blur variance >=80 (heuristic, calibrate on fixtures). Clear picture alone is not evidence of correct repair. Human reviewer confirms relevance; failed validation requests retake. No AI component recognition required in MVP; do not describe image quality as object detection.
- PART_CODE: server decodes QR/barcode image using @zxing/library from luminance pixels; compare decoded string with task's allocated SKU; undecodable/wrong code fails. Manual text entry may identify the part for stock lookup but cannot satisfy a required scan. Code proves record match, not actual installation or part compatibility.
- REPORT_OCR: image only (PNG/JPEG), OCR with tesseract.js English; show extracted text and confidence. In synthetic fixtures expect JOB: displayNumber, TASK: repairType, RESULT: PASS; parse normalized fields deterministically, require matching job/type and result PASS, confidence threshold 70 (demo heuristic), missing/uncertain -> REVIEW_REQUIRED, FAIL -> FAILED. For actual reports, support manual qualified review only with explicit typed template/standards; no automatic pass from arbitrary report and no invented manufacturer limits. Sample result PASS is fixture text, not mechanical assurance. OCR errors cannot be overridden by simple checkbox; re-upload valid evidence or record documented qualified review under an explicitly supported rule, with no fake OCR success.
- QC_SUPERVISOR: separate authorized QC reviewer checks task evidence and inspects physical work (in demo, attest illustrative workflow only). Decision, notes, timestamp, current version and evidence hashes required. Seed synthetic data and generated sample labels must remain visible. No evidence can certify physical safety; human reviewer responsible.
- File hash SHA-256 recomputed on retrieval/QC/release; reject modified/missing file. Hash detects change relative to stored digest, not truth/authenticity. Prevent reuse of exact evidence file across different demo jobs by hash with clear message; preserve same requirement retry history.
- Release gate: compute in backend, not UI. Require current stage PAID, active customer approval, all active tasks complete, all required evidence validated, no outstanding QC rejection or stale snapshot, separate QC approval matching estimate/evidence, integrity of stored bytes, and matching paid invoice. Otherwise HTTP 409 with blocker codes and details. Same check for direct endpoint. Idempotent release and case indexing.
- If QC fails, return to rework and permit retakes; audit reasons. Changing evidence after approval invalidates QC; before billing allowed, after billing reject changes and require explicit manager review (no silent bypass). Optional evidence does not satisfy a required item of a different type.

### 9. REST API contract (minimal)
All endpoints authenticated except login/health; server branch/role checks, schema validation, revision on mutation. JSON errors {code,message,details}; 400 invalid, 401 no session, 403 forbidden, 404 inaccessible, 409 invalid stage/revision/blockers, 422 validation failure, 503 model/OCR unavailable. Do not leak internals.
- POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me
- GET /api/health (store/model/OCR readiness; no secrets)
- GET/POST /api/bookings, PATCH /api/bookings/:id, POST /api/bookings/:id/check-in, POST /api/bookings/:id/inspect, POST /api/bookings/:id/job-card
- GET/POST /api/customers, GET/POST /api/vehicles; PATCH corresponding IDs for nonfinal records
- GET /api/jobs, GET /api/jobs/:id, PATCH /api/jobs/:id (allowed edit fields only)
- POST /api/jobs/:id/estimate, /approve, /assign, /allocate-parts, /start, /complete-task, /submit-qc (distinct requests, respective role)
- POST /api/jobs/:id/similar-cases; GET /api/repair-cases/:id; GET /api/repair-cases; POST /api/repair-cases/index-pending (admin); POST /api/repair-cases/:id/flag-repeat (manager)
- GET /api/jobs/:id/requirements; POST /api/jobs/:id/requirements/:rid/evidence (multipart upload, or type-specific record), GET /api/evidence/:id/file (authorized)
- POST /api/jobs/:id/qc-review; POST /api/jobs/:id/invoice; POST /api/jobs/:id/payment; GET /api/jobs/:id/release-status; POST /api/jobs/:id/release; POST /api/jobs/:id/feedback
- GET /api/audit?jobId=...; GET /api/inventory; GET /api/dashboard
- optional GET /api/demo/fixtures/:jobId/:requirementId (generate synthetic QR/report for a specific job and SKU; downloaded file must still be uploaded and verified normally, no auto pass). Use local npm qrcode for QR generation and a tested pure-JS image generation path for report fixtures; do not claim synthetic files are actual repair evidence.

### 10. Acceptance priorities and demo script
P0: working booking-to-delivery path, all real CRUD, durable restart, true semantic Top 3 with exclusion, actual evidence processing incl wrong code/OCR failure, QC permission, server release blocked before conditions, verified new case indexed, repeat review exclusion. P1: width responsive, feedback, convenient fixtures, polished filters/empty states. Drop decorative UI first, never P0 integrity. See TEST_CASES.md.
Live story: seed dataset; choose Chennai/Coimbatore; create brand-new Hyundai i20 2020 1.2L petrol AC complaint using same normalized engine label as JSON; view historical cases; record simulated diagnosis and approved AC service; assign, reserve part if required, enter work; deliberately submit missing/invalid evidence -> show blocked; upload genuine test fixture image/report and correct code as required -> display real extracted result; QC login approves; manual demo payment; deliver; new job same specs -> retrieve newly published case; repeat complaint flag -> case excluded. Show synthetic badge and explain no actual workshop deployment or diagnosis guarantee.

### 11. Seed file integration and QC ordering clarifications
- Import `repair_cases.json` from its top-level `cases` array and verify `metadata.recordCount` and `metadata.eligibleCount`. Map branch IDs `chennai` and `coimbatore` to the single demo tenant `tenant-demo`. A QC_PASSED synthetic historical record is an illustrative simulation, never a real verified repair. Preserve its provenance and show it visibly in the UI. Seed imports must not overwrite edited/new records on restart.
- Import the `templates`, `conditionalPartRequirements` and `demoInventory` arrays from `evidence_templates.json`. Keep template versions immutable once snapshotted. Use `repairType` as template key. For approved replacement SKUs, add missing material/part-code requirements; use template's consumables exception only where explicitly defined. Demo SKU identifiers are never actual fitment claims; no mandatory parts for the default AC demo. Barcode checks must match all required issued SKUs.
- Avoid circular QC gate: QC_SUPERVISOR is deliberately excluded from prerequisites for submitting to QC. All other mandatory evidence must be valid; the independent QC reviewer then performs the qualified inspection attestation and approval, which atomically satisfies QC_SUPERVISOR. Release revalidates this requirement, all current evidence, estimate version and invoice/payment. No self-approval or bypass.
