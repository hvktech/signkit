// Best-effort PDF/A-2b preparation without Ghostscript. Declares conformance (XMP pdfaid), adds an sRGB
// OutputIntent, removes JavaScript / actions that PDF/A forbids. It does NOT embed missing fonts or
// convert colour spaces, so the result is not guaranteed to pass a validator such as veraPDF.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from 'pdf-lib'
import { randomBytes } from 'crypto'
import { qpdfTransform } from './qpdf'

const N = (s: string): PDFName => PDFName.of(s)

/** Minimal ICC v2 display profile approximating sRGB (D50-adapted primaries, gamma 2.2). */
export function buildSrgbIcc(): Uint8Array {
  const s15 = (v: number): number => Math.round(v * 65536) | 0
  const xyz = (x: number, y: number, z: number): Buffer => {
    const b = Buffer.alloc(20)
    b.write('XYZ ', 0, 'ascii')
    b.writeInt32BE(s15(x), 8); b.writeInt32BE(s15(y), 12); b.writeInt32BE(s15(z), 16)
    return b
  }
  const desc = (t: string): Buffer => {
    const b = Buffer.alloc(12 + t.length + 1 + 4 + 4 + 2 + 1 + 67)
    b.write('desc', 0, 'ascii')
    b.writeUInt32BE(t.length + 1, 8)
    b.write(t, 12, 'ascii')
    return b
  }
  const text = (t: string): Buffer => {
    const b = Buffer.alloc(8 + t.length + 1)
    b.write('text', 0, 'ascii')
    b.write(t, 8, 'ascii')
    return b
  }
  const curv = Buffer.alloc(14)
  curv.write('curv', 0, 'ascii'); curv.writeUInt32BE(1, 8); curv.writeUInt16BE(0x0233, 12) // gamma 2.2
  const tags: [string, Buffer][] = [
    ['desc', desc('sRGB IEC61966-2.1 (SignKit approximation)')],
    ['cprt', text('No copyright, use freely')],
    ['wtpt', xyz(0.9642, 1.0, 0.8249)],
    ['rXYZ', xyz(0.4361, 0.2225, 0.0139)],
    ['gXYZ', xyz(0.3851, 0.7169, 0.0971)],
    ['bXYZ', xyz(0.1431, 0.0606, 0.7141)],
    ['rTRC', curv]
  ]
  const pad = (n: number): number => (n + 3) & ~3
  const tableLen = 4 + (tags.length + 2) * 12
  let off = 128 + tableLen
  const entries: { sig: string; off: number; len: number }[] = []
  const blobs: Buffer[] = []
  for (const [sig, data] of tags) {
    entries.push({ sig, off, len: data.length })
    const padded = Buffer.alloc(pad(data.length)); data.copy(padded)
    blobs.push(padded)
    off += padded.length
  }
  const trc = entries.find((e) => e.sig === 'rTRC')!
  entries.push({ sig: 'gTRC', off: trc.off, len: trc.len }, { sig: 'bTRC', off: trc.off, len: trc.len })
  const size = off
  const h = Buffer.alloc(128)
  h.writeUInt32BE(size, 0)
  h.writeUInt32BE(0x02100000, 8)
  h.write('mntr', 12, 'ascii'); h.write('RGB ', 16, 'ascii'); h.write('XYZ ', 20, 'ascii')
  h.writeUInt16BE(2024, 24); h.writeUInt16BE(1, 26); h.writeUInt16BE(1, 28)
  h.write('acsp', 36, 'ascii')
  h.writeInt32BE(s15(0.9642), 68); h.writeInt32BE(s15(1.0), 72); h.writeInt32BE(s15(0.8249), 76)
  const table = Buffer.alloc(tableLen)
  table.writeUInt32BE(entries.length, 0)
  entries.forEach((e, i) => {
    table.write(e.sig, 4 + i * 12, 'ascii'); table.writeUInt32BE(e.off, 8 + i * 12); table.writeUInt32BE(e.len, 12 + i * 12)
  })
  return new Uint8Array(Buffer.concat([h, table, ...blobs]))
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function xmp(o: { title?: string; author?: string; subject?: string; producer: string; creatorTool: string; created: Date; modified: Date; docId: string }): string {
  const iso = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z')
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/">
   <pdfaid:part>2</pdfaid:part>
   <pdfaid:conformance>B</pdfaid:conformance>
   <dc:format>application/pdf</dc:format>
${o.title ? `   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(o.title)}</rdf:li></rdf:Alt></dc:title>\n` : ''}${o.author ? `   <dc:creator><rdf:Seq><rdf:li>${esc(o.author)}</rdf:li></rdf:Seq></dc:creator>\n` : ''}${o.subject ? `   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(o.subject)}</rdf:li></rdf:Alt></dc:description>\n` : ''}   <xmp:CreateDate>${iso(o.created)}</xmp:CreateDate>
   <xmp:ModifyDate>${iso(o.modified)}</xmp:ModifyDate>
   <xmp:MetadataDate>${iso(o.modified)}</xmp:MetadataDate>
   <xmp:CreatorTool>${esc(o.creatorTool)}</xmp:CreatorTool>
   <pdf:Producer>${esc(o.producer)}</pdf:Producer>
   <xmpMM:DocumentID>uuid:${o.docId}</xmpMM:DocumentID>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
}

export interface PdfaResult { data: Uint8Array; notes: string[] }

export async function preparePdfA(input: Uint8Array): Promise<PdfaResult> {
  const notes: string[] = []
  let bytes = input
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
  } catch {
    throw new Error('This file is not a valid PDF or is damaged. Try the Repair PDF tool first.')
  }
  if (doc.isEncrypted) {
    // Remove encryption (works when no open-password is set).
    try {
      bytes = (await qpdfTransform(bytes, (i, o) => ['--decrypt', '--', i, o])).data
    } catch {
      throw new Error('This PDF is password-protected. Unlock it first with the Unlock PDF tool.')
    }
    doc = await PDFDocument.load(bytes, { updateMetadata: false })
    notes.push('Removed encryption (not allowed in PDF/A).')
  }

  const cat = doc.catalog
  // JavaScript and auto-run actions are forbidden.
  const names = cat.lookupMaybe(N('Names'), PDFDict)
  if (names?.has(N('JavaScript'))) { names.delete(N('JavaScript')); notes.push('Removed document JavaScript.') }
  if (cat.has(N('OpenAction'))) {
    const oa = cat.lookup(N('OpenAction'))
    if (oa instanceof PDFDict) { cat.delete(N('OpenAction')); notes.push('Removed open action.') }
  }
  cat.delete(N('AA'))
  if (names?.has(N('EmbeddedFiles'))) { names.delete(N('EmbeddedFiles')); notes.push('Removed file attachments.') }
  for (const p of doc.getPages()) {
    p.node.delete(N('AA'))
    const annots = p.node.Annots()
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i)
      if (!(a instanceof PDFDict)) continue
      a.delete(N('AA'))
      const act = a.lookup(N('A'))
      if (act instanceof PDFDict && act.get(N('S')) === N('JavaScript')) a.delete(N('A'))
      // Annotations must be printable (F flag bit 3) and not hidden.
      const f = a.lookup(N('F'))
      const flags = f instanceof PDFNumber ? f.asNumber() : 0
      a.set(N('F'), PDFNumber.of((flags | 4) & ~(1 | 2 | 32)))
    }
  }
  const acro = cat.lookupMaybe(N('AcroForm'), PDFDict)
  if (acro?.has(N('NeedAppearances'))) acro.delete(N('NeedAppearances'))
  if (acro?.has(N('XFA'))) { acro.delete(N('XFA')); notes.push('Removed XFA form data.') }

  // Metadata (Info + matching XMP).
  const now = new Date()
  const title = doc.getTitle() ?? undefined
  const author = doc.getAuthor() ?? undefined
  const subject = doc.getSubject() ?? undefined
  const created = doc.getCreationDate() ?? now
  const producer = 'SignKit'
  const creatorTool = doc.getCreator() ?? 'SignKit'
  doc.setProducer(producer)
  doc.setCreator(creatorTool)
  doc.setCreationDate(created)
  doc.setModificationDate(now)
  const docId = randomBytes(16).toString('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
  const meta = doc.context.stream(Buffer.from(xmp({ title, author, subject, producer, creatorTool, created, modified: now, docId }), 'utf8'), {
    Type: 'Metadata', Subtype: 'XML'
  })
  cat.set(N('Metadata'), doc.context.register(meta))

  // sRGB output intent.
  const icc = doc.context.flateStream(buildSrgbIcc(), { N: 3 })
  const intent = doc.context.obj({
    Type: 'OutputIntent', S: 'GTS_PDFA1',
    OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
    Info: PDFString.of('sRGB IEC61966-2.1'),
    RegistryName: PDFString.of('http://www.color.org'),
    DestOutputProfile: doc.context.register(icc)
  })
  cat.set(N('OutputIntents'), doc.context.obj([doc.context.register(intent)]) as PDFArray)

  // Trailer ID is mandatory.
  const id = PDFHexString.of(randomBytes(16).toString('hex'))
  doc.context.trailerInfo.ID = doc.context.obj([id, id])

  let out: Uint8Array = await doc.save({ useObjectStreams: false })
  try {
    // qpdf rewrite normalizes structure; keep object streams off for widest validator compatibility.
    out = (await qpdfTransform(out, (i, o) => ['--object-streams=disable', '--compress-streams=y', '--', i, o])).data
  } catch { /* keep pdf-lib output */ }
  notes.push('Fonts and colour spaces are not converted. Validate with a PDF/A checker if certification is required.')
  return { data: out, notes }
}
