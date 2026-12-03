<div align="center">

<img src="app/build/icon.png" width="96" alt="SignKit icon" />

# SignKit

**E-signatures and PDF tools that run entirely on your own PC.**
Send documents for signature from your own email account. Signers sign in their browser from a link, with nothing to install. No subscription, no cloud account, no third-party server holding your documents.

<a href="https://github.com/hvktech/signkit/releases/latest/download/SignKit-Setup-1.4.1.exe"><img src="https://img.shields.io/badge/Download-Windows%20installer-ff7a1a?style=for-the-badge&logo=windows&logoColor=white" alt="Download the Windows installer" /></a>

[Releases](https://github.com/hvktech/signkit/releases) · [Features](#features) · [How signing works](#how-signing-works) · [Build from source](#build-from-source)

<img src="docs/screenshots/home-light.png" alt="SignKit home screen" width="900" />

</div>

---

## Download

| | |
|---|---|
| **Windows installer** | [SignKit-Setup-1.4.1.exe](https://github.com/hvktech/signkit/releases/latest/download/SignKit-Setup-1.4.1.exe) |
| **Version** | 1.4.1 ([release notes](https://github.com/hvktech/signkit/releases/tag/v1.4.1)) |
| **Requirements** | Windows 10 or 11, 64-bit |

## Features

### ✍️ Send for signature
- **Sign from an email link.** Signers open a secure link and sign in any browser, on desktop or phone. They don't need an account or an app.
- **Multiple signers and roles.** You can have signers, approvers and CC recipients, sent in order or all at once.
- **Smart fields.** Signature, initials, date, text, checkbox, radio, number, formulas and attachments, with validation and conditional fields.
- **Reminders and expiry.** Automatic reminders, expiry dates, resend, correct and void.
- **Bulk send.** Send one template to many people from a CSV file.
- **Templates.** Save any prepared document and reuse it.
- **Signer identity.** Signers confirm they are the named person, and every step is logged in a tamper-evident audit trail.
- **History.** Keeps sealed signed copies and certificates until you delete them.

### 📄 PDF tools (all offline)
Merge, split, organize, rotate, compress, flatten, optimize for web, repair, PDF/A prep, images ↔ PDF, Office → PDF, OCR, protect, unlock, redact, edit metadata, and more.

### 📧 Your own email
- Gmail, Outlook, Yahoo, iCloud, Zoho, Fastmail, Proton (via Bridge), Microsoft 365, Google Workspace, any SMTP server, and free relays such as Brevo, SMTP2GO, Mailjet and Resend.
- **Sign in with Google or Microsoft**, or use an app password. The app includes step-by-step setup guides for every provider.

### 🖱️ Desktop drop shortcut
- **Shift-drag radial menu.** Start dragging any file, press **Shift**, and drop it on a slice: e-sign, convert (PDF, PNG, JPG, WEBP), compress, merge, OCR, rotate or protect.
- **Floating drop bubble** you can drag anywhere, for the same menu without a shortcut.
- **Image, music and video tools:** remove backgrounds on your PC, compress images to a size, make icons and slideshows; convert audio (MP3, M4A, WAV, OGG, FLAC), even out volume and trim silence; convert or compress video, make GIFs, mute, rotate and grab frames.
- **Second ring** of choices (quality, DPI, size, crop shape, stamp), **repeat last** from the centre, your own slice order, and six **dial themes**.
- Results are saved next to the original, and a toast offers **Open**, **Show in folder** and **Undo**.

### 🔒 Private by design
- Everything is stored in an **AES-256-GCM encrypted vault**. The key is protected by Windows.
- Signing pages are **end-to-end encrypted**. The decryption key travels only in the link's `#fragment`, which is never sent to any server.
- Colorful light and dark themes.

## Screenshots

| Light | Dark |
|---|---|
| <img src="docs/screenshots/home-light.png" alt="Home, light theme" /> | <img src="docs/screenshots/home-dark.png" alt="Home, dark theme" /> |
| <img src="docs/screenshots/tools-light.png" alt="PDF tools, light theme" /> | <img src="docs/screenshots/tools-dark.png" alt="PDF tools, dark theme" /> |
| <img src="docs/screenshots/documents-light.png" alt="Documents, light theme" /> | <img src="docs/screenshots/documents-dark.png" alt="Documents, dark theme" /> |
| <img src="docs/screenshots/history-light.png" alt="History, light theme" /> | <img src="docs/screenshots/history-dark.png" alt="History, dark theme" /> |

## How signing works

```
 You (SignKit on your PC)                         Signer (any browser)
 ┌──────────────────────┐   email with link   ┌──────────────────────┐
 │ local signing server │ ──────────────────▶ │  https://….trycloud  │
 │  + Cloudflare tunnel │ ◀────────────────── │  flare.com/#key      │
 └──────────────────────┘  encrypted reply    └──────────────────────┘
```

1. SignKit runs a small signing server on your PC and exposes it through a free **Cloudflare Quick Tunnel**. You don't need an account or any setup.
2. Each signer gets an email with a link. The document is encrypted, and only the key inside that link can open it.
3. When everyone has signed, SignKit seals the PDF, attaches the audit certificate and emails the final copy.

SignKit starts with Windows and runs quietly in the tray, so links keep working. If the tunnel address changes after a restart, waiting signers automatically get an email with the updated link. If signers are still waiting when you shut down, SignKit warns you first.

## Install

1. Download **[SignKit-Setup-1.4.1.exe](https://github.com/hvktech/signkit/releases/latest/download/SignKit-Setup-1.4.1.exe)**.
2. Run it. The installer isn't code-signed yet, so Windows SmartScreen may show a warning. Click **More info → Run anyway**.
3. Add your email account in **Settings → Email** and send your first document.

## Build from source

Requirements: Node.js 20+ and Windows.

```powershell
cd app
npm install
# download cloudflared.exe into app/vendor/cloudflared/ (see app/scripts-fetch-vendor.md)
npm run dev      # run in development
npm run dist     # build the Windows installer into app/dist/
```

Tech stack: Electron, React, TypeScript, Tailwind CSS, pdf-lib, PDF.js, nodemailer, and cloudflared.

## License

[MIT](LICENSE) © 2026 hvktech. Bundled third-party tools (cloudflared, qpdf, Tesseract, LibreOffice) keep their own licenses.
