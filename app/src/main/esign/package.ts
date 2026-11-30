// .signkit package: a zip with manifest.json (SignPackageManifest) + document.pdf
import JSZip from 'jszip'
import type { AuditEvent, SignPackageManifest } from '@shared/types'

export interface ParsedPackage {
  manifest: SignPackageManifest & { audit?: AuditEvent[] }
  pdf: Uint8Array
}

export async function buildPackage(manifest: SignPackageManifest & { audit?: AuditEvent[] }, pdf: Uint8Array): Promise<Buffer> {
  const zip = new JSZip()
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  zip.file('document.pdf', pdf)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

export async function parsePackage(data: Uint8Array): Promise<ParsedPackage> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch {
    throw new Error('This is not a valid SignKit package')
  }
  const mf = zip.file('manifest.json')
  const doc = zip.file('document.pdf')
  if (!mf || !doc) throw new Error('The package is incomplete')
  const manifest = JSON.parse(await mf.async('string')) as ParsedPackage['manifest']
  if (manifest.format !== 'signkit-envelope' || manifest.version !== 1) throw new Error('Unsupported package version')
  return { manifest, pdf: await doc.async('uint8array') }
}
