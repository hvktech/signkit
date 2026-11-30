# E-Signature + PDF Toolkit — Market & Tech Research (Dec 2026)

## 1. Commercial e-signature products

| Product | Strengths | Weaknesses / gaps | Pricing (approx.) |
|---|---|---|---|
| **DocuSign** | Market leader, deep integrations (Salesforce, MS), audit trail, templates, bulk send, PowerForms, CLM | Expensive, per-envelope limits, cluttered UI | ~$10–65/user/mo |
| **Adobe Acrobat Sign** | Bundled with Acrobat PDF tools, strong PDF fidelity, QES via TSPs | Heavy, confusing licensing | ~$13–40/user/mo |
| **Dropbox Sign (HelloSign)** | Clean UX, good developer API | Fewer PDF tools | ~$15–25/user/mo |
| **PandaDoc** | Document builder + quotes/payments + e-sign | Sales-doc focused, pricey | ~$19–65/user/mo |
| **SignNow / Zoho Sign / SignWell / Yousign** | Cheaper, decent features; Yousign strong in EU eIDAS | Smaller ecosystems | ~$8–30/user/mo |
| **Smallpdf / iLovePDF / PDF24** | All-in-one PDF tools + simple sign; huge SEO traffic | Uploads files to servers (privacy), sign is basic | Free tier + ~$9–12/mo |

**Common features users expect:** drag-drop fields (signature, initials, date, text, checkbox, dropdown, attachment), multi-signer with sequential/parallel order, email/SMS reminders & expiry, templates, bulk send, self-sign, in-person sign, signer authentication (email OTP, SMS OTP, ID check), audit trail / certificate of completion, tamper-evident final PDF, webhooks + REST API, embedded signing, branding/white-label, team roles, mobile-friendly signing.

## 2. Open-source e-signature projects

| Project | Stack | License | Notes |
|---|---|---|---|
| **Documenso** | Next.js, Prisma, Postgres, tRPC | AGPL-3.0 | "Open DocuSign alternative"; PKCS#7 signing with P12 cert, templates, API, webhooks. Best reference architecture. |
| **DocuSeal** | Ruby on Rails, Vue | AGPL-3.0 | Very polished form-builder UX, embeddable, API, PDF signature verification. |
| **OpenSign** | React, Node/Parse, MongoDB | AGPL-3.0 | Feature-rich, templates, OTP, Zapier. |
| **LibreSign** | Nextcloud app (PHP) | AGPL-3.0 | Good for Nextcloud users. |

Takeaway: all major OSS competitors are AGPL — fine to *learn from*, but copying code forces your product to be AGPL. Build with permissive libs (MIT/Apache) if you want a closed or dual-licensed product.

## 3. Open-source PDF tool suites

| Project | Stack | License | Features |
|---|---|---|---|
| **Stirling-PDF** | Java/Spring + JS | MIT (core) | 50+ tools: merge, split, organize, rotate, compress, OCR, convert, watermark, redact, sign, add password, pipelines. Self-hosted leader. |
| **BentoPDF** | Pure client-side JS | Apache-2.0 | All processing in-browser (privacy selling point). |
| **PDF Arranger / PDFsam Basic** | Python GTK / Java | GPL / AGPL | Desktop merge/split/reorder. |
| **OCRmyPDF** | Python | MPL-2.0 | Best-in-class OCR → searchable PDF (Tesseract). |

## 4. Core libraries (building blocks)

| Need | Recommended (license) | Alternatives |
|---|---|---|
| Render/view PDF in browser | **PDF.js** (Apache-2.0) | react-pdf (wraps PDF.js) |
| Edit PDF in browser/Node (merge, split, reorder, rotate, stamp fields, forms) | **pdf-lib** (MIT) | pdfme (MIT) for templates |
| Low-level repair, linearize, encrypt, lossless optimize | **qpdf** (Apache-2.0) / **pikepdf** (MPL) | pdfcpu (Go, Apache) |
| Compression (image downsampling) | **Ghostscript** (AGPL — run as separate CLI process, or buy license) | qpdf + image recompress via sharp/Pillow; MuPDF (AGPL) |
| Digital signatures (PAdES / PKCS#7) | **pyHanko** (MIT) — best: PAdES B-B→B-LTA, timestamps, LTV, validation | @signpdf/signpdf (MIT, Node); EU **DSS** (LGPL, Java) for eIDAS-grade |
| Timestamping | RFC 3161 TSA (FreeTSA, DigiCert, Sectigo) | — |
| OCR | **OCRmyPDF + Tesseract** | — |
| Office → PDF | **LibreOffice headless** / Gotenberg (MIT, Docker API) | — |
| PDF → image | pdftoppm (Poppler, GPL CLI) / PDF.js | — |
| Client-side heavy ops | qpdf/Ghostscript compiled to **WASM** | — |

## 5. Legal & standards essentials

- **US:** ESIGN Act + UETA — needs intent to sign, consent to do business electronically, association of signature with record, record retention.
- **EU:** eIDAS (+ eIDAS 2.0) — SES (simple), AdES (advanced, uniquely linked/identifies signer), QES (qualified, needs QTSP + qualified cert/device).
- **India:** IT Act 2000 — Aadhaar eSign via licensed ESPs, DSC (Class 3) tokens.
- **Technical standards:** PAdES (ETSI EN 319 142), PKCS#7/CMS, RFC 3161 timestamps, LTV (DSS dictionary w/ OCSP/CRL), PDF/A for archiving, SHA-256 document hashing.
- **Evidence package:** audit trail (IP, user agent, timestamps, auth method, events: sent/viewed/signed/declined), certificate of completion page appended, document hash before and after.
- **Compliance targets:** SOC 2, GDPR (data residency, deletion), HIPAA (BAA) for healthcare.

## 6. Market gaps / differentiation opportunities

1. **Privacy-first:** PDF tools run 100% in the browser (WASM) — files never leave the device; only signing workflows touch the server, with E2E/at-rest encryption.
2. **One app for both:** sign + full PDF toolkit (most rivals do one well, the other poorly).
3. **Fair pricing:** unlimited envelopes, flat pricing, generous free tier; self-host option.
4. **Real PAdES-LTV signatures** by default (many cheap tools just paste an image).
5. **Developer-first API + embeddable signing** at low cost.
6. **AI assists:** auto-detect signature/date fields, summarize contract, flag risky clauses, chat with PDF.
7. **Regional signing:** plug-in providers (Aadhaar eSign, eIDAS QTSP, DSC USB tokens).
