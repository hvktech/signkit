// Verify PDF digital signatures (adbe.pkcs7.detached / CAdES) with node-forge.
import forge from 'node-forge'
import { createHash } from 'crypto'
import type { SignatureVerification } from '@shared/types'
import { certInfoOf, commonName } from './cert'

const OID_MD = '1.2.840.113549.1.9.4'
const OID_TIME = '1.2.840.113549.1.9.5'

/* eslint-disable @typescript-eslint/no-explicit-any */
export function verifyPdf(input: Uint8Array): SignatureVerification {
  const buf = Buffer.from(input)
  const str = buf.toString('latin1')
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g
  const sigs: SignatureVerification['signatures'] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(str))) {
    const [a, b, c, d] = m.slice(1, 5).map(Number)
    const entry: SignatureVerification['signatures'][number] = {
      signer: 'Unknown',
      intact: false,
      coversWholeDocument: c + d === buf.length && a === 0
    }
    try {
      if (c + d > buf.length) throw new Error('Signature byte range exceeds file size')
      const hex = str.slice(a + b, c).replace(/[<>\s]/g, '')
      const der = Buffer.from(hex, 'hex').toString('binary')
      const asn = forge.asn1.fromDer(der, { strict: false, parseAllBytes: false } as any)
      const msg = forge.pkcs7.messageFromAsn1(asn) as any
      const raw = msg.rawCapture
      const attrs: any[] = raw.authenticatedAttributes ?? []
      const algOid = forge.asn1.derToOid(raw.digestAlgorithm)
      const algName = (forge.pki.oids as any)[algOid] as string // e.g. 'sha256'
      const signed = Buffer.concat([buf.subarray(a, a + b), buf.subarray(c, c + d)])
      const contentDigest = createHash(algName).update(signed).digest('binary')

      let attrDigest: string | null = null
      for (const at of attrs) {
        const oid = forge.asn1.derToOid(at.value[0].value)
        if (oid === OID_MD) attrDigest = at.value[1].value[0].value
        if (oid === OID_TIME) {
          const t = at.value[1].value[0]
          entry.signedAt = (t.type === forge.asn1.Type.UTCTIME ? forge.asn1.utcTimeToDate(t.value) : forge.asn1.generalizedTimeToDate(t.value)).toISOString()
        }
      }
      const set = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs)
      const md = (forge.md as any)[algName].create()
      md.update(forge.asn1.toDer(set).getBytes())
      const certs: forge.pki.Certificate[] = msg.certificates ?? []
      let signerCert: forge.pki.Certificate | undefined
      for (const cert of certs) {
        try {
          if ((cert.publicKey as forge.pki.rsa.PublicKey).verify(md.digest().bytes(), raw.signature)) {
            signerCert = cert
            break
          }
        } catch {
          /* try next */
        }
      }
      if (signerCert) {
        entry.signer = commonName(signerCert)
        entry.certificate = certInfoOf(signerCert)
      } else if (certs[0]) {
        entry.signer = commonName(certs[0])
        entry.certificate = certInfoOf(certs[0])
      }
      const digestOk = attrDigest !== null && attrDigest === contentDigest
      entry.intact = digestOk && !!signerCert
      if (!digestOk) entry.error = 'The document was changed after it was signed'
      else if (!signerCert) entry.error = 'Signature value does not match the certificate'
      if (!entry.signedAt && msg.rawCapture?.signingTime) entry.signedAt = String(msg.rawCapture.signingTime)
    } catch (e) {
      entry.error = (e as Error).message || 'Could not read signature'
    }
    sigs.push(entry)
  }
  // Fall back to /M date in the signature dictionary
  return { signed: sigs.length > 0, signatures: sigs }
}
