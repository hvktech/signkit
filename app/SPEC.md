# SignKit — Implementation Spec (for contributors/agents)

Offline Electron desktop app: private PDF toolkit + e-signature workflows. Everything is stored locally in an
encrypted vault; all processing is local. The only network use is the user's own email account (SMTP/IMAP).

## Stack (already installed — do NOT run npm install; if a package is truly needed, report it)
Electron 45 + electron-vite, React 19, TypeScript strict, Tailwind v4, zustand, lucide-react, pdf-lib, pdfjs-dist 6,
@signpdf/signpdf + @signpdf/signer-p12 + @signpdf/placeholder-pdf-lib, node-forge, nodemailer, imapflow, mailparser,
jszip, @dnd-kit/*. Fonts: Inter Variable (UI), JetBrains Mono (IDs/hashes), Caveat / Great Vibes / Dancing Script
(typed signatures; CSS vars `--font-sig-caveat|vibes|dancing`, already loaded).

## Layout
```
src/shared/types.ts            domain types (Envelope, Field, Recipient, AuditEvent, MailAccount, Profile, ...)
src/main/index.ts              window + core IPC (profile:get/set, fs:openPdfs, fs:readFile, fs:save, fs:saveMany, shell:reveal, shell:openExternal, app:info)
src/main/vault.ts              encrypted storage: writeBlob/readBlob/writeJson/readJson/listDir/removeBlob/hasBlob, sha256, uid
src/main/ipc/pdf.ts            registerPdfIpc()   — owned by TOOLS agent
src/main/ipc/esign.ts          registerEsignIpc() — owned by ESIGN agent (may add src/main/esign/*.ts)
src/main/ipc/mail.ts           registerMailIpc() + exported mail API — owned by MAIL agent (may add src/main/mail/*.ts)
src/preload/index.ts           window.api.invoke(channel, ...args), window.api.on(channel, cb)
src/renderer/src/components/ui.tsx   Button, Input, Select, Field, Card, Badge, PageHeader, Modal, Empty, DropZone, toast, cx
src/renderer/src/lib/pdf.ts          loadPdf, renderPage, thumbnail, pageToImage, formatBytes, stripExt
src/renderer/src/lib/nav.ts          useNav().go(route) — see Route union for all screens
src/renderer/src/features/tools/     TOOLS agent:  ToolsPage.tsx exporting { ToolsPage, ToolPage({tool}) }
src/renderer/src/features/esign/     ESIGN agent:  index.ts exporting { SelfSignPage, EnvelopesPage, EnvelopeNewPage({templateId?}),
                                     EnvelopeDetailPage({id}), SignPackagePage({path?}), TemplatesPage, VerifyPage }, and default export CertificatePanel.tsx
src/renderer/src/features/mail/      MAIL agent:   default export MailAccountsPanel.tsx (+ any helpers)
```
Never edit files owned by another agent. Shared files (types.ts, ui.tsx, pdf.ts, nav.ts, App.tsx, index.ts) — only
append-only additions if unavoidable, and say so in your report.

## UI/UX rules
Calm "Linear meets Stripe" look. Use the tokens (bg-bg, bg-panel, bg-sunken, border-line, text-ink, text-muted,
text-faint, bg-accent, text-accent, bg-accent-soft, text-ok/warn/danger), rounded-[var(--radius-card)] cards,
PageHeader at top of each page, lucide icons at size-4/size-5. 8px spacing grid. Every async action shows loading
state; errors go to toast.error. Keyboard accessible, labelled buttons. Works in light and dark (`.dark` class).
Copy is plain and short. Main content width is ~1180px.

## Channel naming
`<module>:<verb>` e.g. `pdf:compressGhostscript`, `esign:listEnvelopes`, `mail:send`. Binary data passes as Uint8Array.

## Cross-module contract: MAIL → ESIGN
`src/main/ipc/mail.ts` MUST export (main-process functions, imported directly by esign code):
```ts
export interface OutgoingMail { to: string[]; cc?: string[]; subject: string; text: string; html?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[]; replyTo?: string }
export async function sendMail(accountId: string | undefined, mail: OutgoingMail): Promise<{ messageId: string }>
  // accountId undefined → default account; throws Error('No email account configured') if none
export interface IncomingSignKitMail { uid: string; from: string; subject: string; date: string;
  attachments: { filename: string; content: Buffer }[] }
export async function fetchSignKitMail(accountId: string | undefined, sinceDays?: number): Promise<IncomingSignKitMail[]>
  // IMAP: messages whose subject contains "[SignKit:" with .signkit or .pdf attachments, unseen-or-recent; marks them seen
export async function getDefaultAccount(): Promise<import('@shared/types').MailAccount | null>
```
ESIGN uses subject format: `[SignKit:<envelopeId>] <title>` for outgoing requests and replies.

## Signing links (served from the sender's own PC — no SignKit server)
- `src/main/esign/signcore.ts`: Node http server bound to **127.0.0.1** on a random (then remembered) port. Routes only:
  `GET /`, `/app.js`, `/logic.js`, `/styles.css`, `/fonts/*` (from `resources/signing-web`), `GET /api/ping`,
  `GET /api/s/:id` (status), `GET /api/s/:id/request` (encrypted request; first fetch records "viewed"),
  `PUT /api/s/:id/reply` (once; 30 MB max). `x-sk-key` = signer secret, checked against its sha256 with a constant-time
  compare. Expired/revoked → 410, already submitted → 409, bad key → 403, unknown → 404; >20 bad keys locks a session (423),
  >30 per IP per 15 min → 429. Security headers (CSP `connect-src 'self' https://cdnjs.cloudflare.com`, no-referrer,
  DENY, nosniff, `Cache-Control: no-store`).
- `src/main/esign/tunnelcore.ts`: runs the bundled `vendor/cloudflared/cloudflared.exe` as a Cloudflare **Quick Tunnel**
  (`tunnel --no-autoupdate --edge-ip-version auto --url http://127.0.0.1:<port>`, falls back to `--protocol http2`),
  parses the `https://*.trycloudflare.com` URL, auto-restarts with backoff, killed (tree) on quit. Optional named tunnel:
  Settings → Signing link → Advanced (token stored in the vault, passed via `TUNNEL_TOKEN` env, never to the renderer).
- `src/main/esign/links.ts`: settings, per-envelope sessions (`envelopes/<id>/web-sessions.json`), encrypted request blobs,
  server/tunnel singletons, IPC events `esign:tunnel` (status) and `esign:changed` (envelope id).
- Link: `https://<host>/#<sessionId>.<signerSecret>.<aesKey>`; documents stay AES-256-GCM end-to-end encrypted with the
  key only in the fragment. A reply PUT is decrypted and merged immediately (no polling) and the UI updates live.
- Quick-tunnel hosts change after a restart: waiting recipients automatically get an "Updated signing link" email (same
  session, new host; at most once per hour per recipient; audit `resent` "link address changed"). Reminders use the
  current host. Emails say gently that the link works while the sender is online with SignKit open.
- Signers can only sign while the sender's PC is on and SignKit runs. The tunnel starts on launch when someone is waiting
  (setting, default on) or on send; closing the window hides to the tray while anyone is waiting (default on);
  optional "Start SignKit when Windows starts" (`--hidden`).
- The legacy `.signkit` package flow below still works (import reply file / check email).

## Legacy .signkit package workflow (offline, email-based)
1. Sender prepares an envelope (PDF + recipients + fields). Stored in vault `envelopes/<id>/envelope.json`, `document.pdf`, `audit.json`.
2. Send: for each recipient in the current signing-order group, create a `.signkit` package (zip: `manifest.json`
   (SignPackageManifest) + `document.pdf`) and email it with a friendly HTML body explaining: "Open this attachment in
   SignKit (free) to review and sign." Also attach a plain PDF copy for reading.
3. Recipient opens the `.signkit` in their SignKit (SignPackagePage) → reviews → fills ONLY their fields → signs
   (consent checkbox for ESIGN/UETA first) or declines → app produces a reply package (same format with updated
   envelope + their stamped values + their own audit events) and either emails it back via their account (replyTo)
   or saves it so they can attach manually.
4. Sender app: "Check for replies" (IMAP via fetchSignKitMail) or "Import reply file" → validates envelope id and
   original hash → merges recipient's field values/status + audit events → sends to next order group → when all signers
   done: flatten values onto the PDF, append a Certificate of Completion page (recipients, timestamps, emails, doc hashes,
   audit summary), then apply PAdES (adbe.pkcs7.detached) digital signature with the local certificate → email final
   PDF to all parties (including CC) → status completed.
5. Audit trail is hash-chained (AuditEvent.prevHash/hash). Include doc SHA-256 at create/send/sign/complete.
6. Local certificate: generated with node-forge on first use (RSA-3072, self-signed, CN = profile name, E = email,
   10y validity), stored as encrypted P12 in vault; user can import their own .p12/.pfx (e.g. a Class 3 DSC export or
   eIDAS cert) with password. CertificatePanel shows details, regenerate/import/export public cert.
