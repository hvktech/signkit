# Build Prompt — "SignKit": Privacy-first E-Sign + PDF Toolkit

> Paste everything below the line into Claude Code (or any coding agent). Adjust the bracketed choices first.

---

You are a senior full-stack engineer and product designer. Build **SignKit**, a production-quality web app that combines (1) legally-binding e-signatures like DocuSign/Documenso and (2) an all-in-one PDF toolkit like iLovePDF/Stirling-PDF — with a **privacy-first** design: PDF tools run entirely in the browser; only signing workflows use the server.

## Tech stack (use exactly unless a blocker arises — explain any deviation)
- **Monorepo:** pnpm + Turborepo. `apps/web` (Next.js 15 App Router, TypeScript strict, Tailwind, shadcn/ui), `apps/signer` (Python FastAPI microservice for cryptographic signing), `packages/pdf-core` (shared TS PDF logic), `packages/db`.
- **DB/Auth/Storage:** PostgreSQL + Prisma; Auth.js (email magic link + Google); S3-compatible storage (MinIO locally) with AES-256 server-side encryption.
- **PDF (client):** PDF.js for rendering, **pdf-lib** for edit ops, qpdf-wasm for lossless optimize/encrypt, Web Workers so the UI never blocks.
- **PDF (server, optional heavy ops):** Ghostscript CLI (separate process, AGPL-isolated) for strong compression, OCRmyPDF for OCR, Gotenberg/LibreOffice for Office→PDF.
- **Signing:** **pyHanko** — PAdES B-T by default (B-LTA optional), RFC 3161 timestamp from configurable TSA, LTV embedding, SHA-256. Signing key from env/KMS (PKCS#12 locally).
- **Email:** Resend/SMTP via React Email templates. **Jobs:** BullMQ + Redis (reminders, expiry, webhooks).
- **Licensing rule:** use only MIT/Apache/BSD/MPL libraries in shipped code. Do NOT copy code from AGPL projects (Documenso, DocuSeal, OpenSign, Stirling-PDF) — reference their UX only.

## Module A — PDF Toolkit (100% client-side, no upload, no login required)
Each tool = its own route `/tools/<name>`, drag-drop upload, live thumbnails, progress bar, download result, "files never leave your device" badge.
1. **Merge** — multiple PDFs, reorder by drag, page-range per file.
2. **Split** — by ranges, every N pages, by bookmarks, extract selected pages.
3. **Organize** — page grid: drag reorder, rotate, delete, duplicate, insert blank, multi-select; undo/redo.
4. **Compress** — presets (Low/Medium/High): image downsample (via canvas/WASM) + object-stream/qpdf optimize; show before/after size. "Extreme" falls back to server Ghostscript only with explicit consent.
5. **Rotate**, **Page numbers**, **Watermark** (text/image, opacity, position), **Crop**.
6. **Images ↔ PDF** (JPG/PNG → PDF, PDF → PNG/JPG per page).
7. **Protect / Unlock** (password, permissions) via qpdf-wasm.
8. **Fill & sign yourself** — draw/type/upload signature, add text/date/check, flatten.
9. **Edit metadata**, **Flatten forms**, **Redact** (true content removal, not black boxes — verify text is gone).
10. Phase 2 (server, opt-in): OCR, Office→PDF, PDF→Word, PDF/A conversion.

## Module B — E-Signature Workflows
- **Document prep:** upload PDF → PDF.js viewer → drag fields (signature, initials, name, email, date-signed, text, checkbox, radio, dropdown, attachment) per recipient, color-coded; required/optional; validation rules; **AI auto-detect** of likely signature/date lines (heuristic on text like "Signature", "Date", underlines — pluggable LLM later).
- **Recipients:** signer / approver / CC / viewer; sequential or parallel order; per-recipient auth: email link (default), email OTP, SMS OTP (Twilio, optional).
- **Sending:** custom message, expiry date, auto-reminders, bulk send from CSV, reusable **templates** with roles, shareable **self-serve signing links**.
- **Signing experience:** no account needed; mobile-first; guided "Next field" flow; draw/type/upload signature with saved signature reuse; decline with reason; ESIGN/UETA consent checkbox before first view; accessible (WCAG 2.2 AA).
- **Completion:** server stamps field values onto the PDF (flatten), appends a **Certificate of Completion** page, then applies one PAdES digital signature + timestamp over the final document so any change is detectable in Adobe Reader. Email final PDF to all parties.
- **Audit trail** (append-only table, hash-chained rows): created, sent, delivered, viewed, field-filled, signed, declined, voided, downloaded — with timestamp (UTC), IP, user agent, auth method, document SHA-256 before/after.
- **Verify page:** public `/verify` — upload a PDF, show signature validity, signer chain, timestamp, and whether it was modified.
- **Dashboard:** envelopes by status (draft, sent, waiting on me, completed, declined, expired, voided), search, filters, void/resend/correct.
- **Teams:** organizations, roles (owner/admin/member), shared templates, branding (logo, colors, custom email sender domain).
- **API & webhooks:** REST API with API keys (`/api/v1/envelopes`, `/templates`), signed webhooks (HMAC) for events, embedded signing via iframe + postMessage. OpenAPI spec auto-generated.

## Security & compliance (non-negotiable)
- Encrypt documents at rest; signed short-lived URLs for downloads; tokens for signing links are random 256-bit, single-envelope scoped, expire.
- Rate limiting, CSRF, strict CSP, input validation with Zod, file type/size validation, malware-safe PDF parsing (reject JS/launch actions in uploaded PDFs or strip them).
- GDPR: data export, hard-delete with retention policy settings, data-region config.
- Never log document contents or signature images.

## UX / design
Clean, calm, trustworthy (think Linear meets Stripe). Light/dark mode. Landing page lists all tools as cards + "Sign a document" CTA. Each tool page is SEO-friendly (title, meta, FAQ section). Fast: Lighthouse ≥ 90.

## Deliverables & process
1. First, output a short architecture doc (diagram in Mermaid, data model, signing sequence) and **wait for my approval**.
2. Then build in milestones, each runnable and tested:
   - M1: monorepo, auth, landing page, Merge/Split/Organize/Rotate/Compress client-side.
   - M2: remaining client tools + self-sign.
   - M3: envelope prep, send, sign, audit trail, certificate, PAdES signing service, verify page.
   - M4: templates, bulk send, reminders, teams, branding.
   - M5: API, webhooks, embedded signing, docs.
   - M6: server-side OCR/convert, hardening, Docker Compose + deploy guide.
3. Tests: Vitest unit tests for pdf-core; pytest for signer (validate output with pyHanko validator — signature must be VALID and INTACT); Playwright E2E for "send → sign → completed PDF verifies".
4. `docker compose up` must run the whole stack locally with seed data. Provide `.env.example`, README with setup, and a license audit of dependencies.
5. Don't fake features: if something is stubbed, mark it clearly with TODO and list it at the end of each milestone.

## Target platforms
[Web only | Web + PWA installable | Web + Electron/Tauri desktop | + Flutter mobile app]

## Regional signing (plugin interface, implement later)
Design a `SignatureProvider` interface so we can add: Aadhaar eSign (India ESP), EU eIDAS QES via a QTSP, USB DSC tokens via a local helper. Default provider = platform PAdES certificate.
