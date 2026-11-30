# Bundled tools (not in git — fetch before `npm run dist`)

| Tool | Source | License | Destination |
|---|---|---|---|
| qpdf 12.4.2 | https://github.com/qpdf/qpdf/releases/download/v12.4.2/qpdf-12.4.2-msvc64.zip | Apache-2.0 | `vendor/qpdf/` (contains `bin/qpdf.exe`) |
| Tesseract English (fast) | https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata | Apache-2.0 | `vendor/tessdata/eng.traineddata` |
| LibreOffice 26.8.3 | https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi | MPL-2.0 | `msiexec /a <msi> /qn TARGETDIR=<tmp>` then move `program`, `share`, `presets` into `vendor/libreoffice/` |
| cloudflared (2026.11.2 tested) | https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe | Apache-2.0 | `vendor/cloudflared/cloudflared.exe` (rename) — serves signing links via a Cloudflare Quick Tunnel |

Unneeded LibreOffice parts are excluded at packaging time by the filter in `electron-builder.yml`.
