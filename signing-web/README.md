# SignKit signing page

Static page that recipients open from the signing email. It decrypts the document in the browser
(AES-256-GCM, WebCrypto), lets the recipient sign, and sends back an encrypted reply through the relay.
No build step. Files: `index.html`, `app.js`, `logic.js` (port of `app/src/shared/esign-logic.ts`), `styles.css`, `_headers`.

Link format: `https://<host>/#<sessionId>.<signerSecret>.<key>`. The part after `#` is never sent to any server.

## Deploy to Cloudflare Pages (project name `signkit-sign`)

### Option A: dashboard drag-and-drop
1. Sign in at https://dash.cloudflare.com and open **Workers & Pages**.
2. Click **Create** > **Pages** > **Upload assets** (Direct Upload).
3. Project name: `signkit-sign`. Click **Create project**.
4. Drag the whole `signing-web` folder (or its files) into the upload box. Click **Deploy site**.
5. The page is live at `https://signkit-sign.pages.dev`.
6. Later updates: open the project > **Create deployment** > upload the folder again.

### Option B: command line
From `C:\Claude Projects\esign`:
```
npx wrangler login
npx wrangler pages project create signkit-sign --production-branch main   # first time only
npx wrangler pages deploy signing-web --project-name signkit-sign
```

### After deploying
- In SignKit: **Settings > Signing link**, set the page URL (default `https://signkit-sign.pages.dev`) and click **Test relay**.
- If you use a custom domain, put that URL in Settings instead.
- If the relay URL ever changes, update `RELAY` at the top of `app.js` **and** the `connect-src` entry in `_headers`, and set the same URL in SignKit Settings.

## Checks
- `_headers` sets a strict CSP (self + relay for connections, cdnjs for pdf.js 4.10.38, Google Fonts), `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`.
- Test locally: serve the folder with any static server, then open a link from a SignKit email with the host replaced by your local URL.
