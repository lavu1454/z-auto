# Z Auto LCNC Automotive Workshop Platform

Z Auto is a secure, multi-tenant LCNC (Low-Code/No-Code) automotive workshop management platform designed for independent repair facilities and multi-branch workshop networks. It features full operational workflows from customer booking and intake to diagnosis, estimate approval, task assignment, quality control (QC), parts inventory, invoicing, delivery, and tamper-evident Digital Repair Passports.

## Core Capabilities & Architecture

- **Multi-Tenant & Multi-Branch Architecture:** Company isolation, secure role-based access control (ADMIN, MANAGER, ADVISOR, TECHNICIAN, QC), branch assignment, and audited membership administration.
- **LCNC Configuration Engine:** Versioned schema series for custom intake forms, dynamic checklists, dropdown master data, company branding, and report templates with cascading precedence layers (Tenant -> Branch -> Platform -> Standard).
- **Document Import & OCR:** Automated import of PDF/PNG/JPEG intake forms using Tesseract.js OCR and BGE vector retrieval with secure candidate selection and bounding-box overlays.
- **Digital Repair Passport:** Immutable issued report snapshots carrying SHA-256 integrity digests, frozen customer/vehicle/task facts, and support for post-issuance amendments.
- **Repair Intelligence & Search:** Cosine-similarity repeat repair case discovery with strict same-tenant data isolation.
- **Dual Persistence Modes:** Full dual support for local durable JSON state (`state.json`) and **Cloud SQL for PostgreSQL** (via Drizzle ORM) with Row-Level Security (RLS) enforcement and interim PostgreSQL media blob storage.

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS, Lucide Icons.
- **Backend:** Node.js, Express, TypeScript (`tsx`), Zod validation, scrypt authentication.
- **Database & Persistence:** Drizzle ORM, PostgreSQL (Cloud SQL), JSON file store (`state.json`).
- **Testing:** Node.js built-in test runner (`node --test`), TypeScript typecheck (`tsc --noEmit`).

## Installation & Local Startup

1. **Prerequisites:** Node.js v22+ and npm.
2. **Install dependencies:**
   ```bash
   npm install
   ```
3. **Configure Environment:**
   Copy `.env.example` to `.env` and set desired options (e.g., `DEMO_MODE=true`).
   ```bash
   cp .env.example .env
   ```
4. **Start Development Server:**
   ```bash
   npm run dev
   ```
   Access the web application at `http://localhost:3000`.

5. **Run Automated Tests:**
   ```bash
   npm test
   ```

6. **Typecheck & Production Build:**
   ```bash
   npm run lint
   npm run build
   ```
