# Bundled tools (not in git — fetch before `npm run dist`)

| Tool | Source | License | Destination |
|---|---|---|---|
| qpdf 12.4.2 | https://github.com/qpdf/qpdf/releases/download/v12.4.2/qpdf-12.4.2-msvc64.zip | Apache-2.0 | `vendor/qpdf/` (contains `bin/qpdf.exe`) |
| Tesseract English (fast) | https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata | Apache-2.0 | `vendor/tessdata/eng.traineddata` |
| LibreOffice 26.8.3 | https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi | MPL-2.0 | `msiexec /a <msi> /qn TARGETDIR=<tmp>` then move `program`, `share`, `presets` into `vendor/libreoffice/` |
| cloudflared (2026.11.2 tested) | https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe | Apache-2.0 | `vendor/cloudflared/cloudflared.exe` (rename) — serves signing links via a Cloudflare Quick Tunnel |

Unneeded LibreOffice parts are excluded at packaging time by the filter in `electron-builder.yml`.

## FFmpeg (music, video and frame tools)
- Download `ffmpeg-n9.1-latest-win64-lgpl-9.1.zip` from https://github.com/BtbN/FFmpeg-Builds/releases/tag/latest
  and check it against that release's `checksums.sha256`.
- Copy `bin/ffmpeg.exe` and `LICENSE.txt` into `app/vendor/ffmpeg/`.
- LGPL build: H.264 uses OpenH264, MP3 uses LAME, plus AAC, Opus, Vorbis, FLAC, VP9, GIF and WebP.

## Background-removal model
- Download `u2netp.onnx` from https://github.com/danielgatis/rembg/releases/tag/v0.0.0
  (MD5 `8e83ca70e441ab06c318d82300c84806`, Apache-2.0) into `app/vendor/models/`.
