// Local signing certificate: self-signed RSA-3072 or user-imported P12, stored encrypted in the vault.
import forge from 'node-forge'
import { randomBytes } from 'crypto'
import type { CertInfo, Profile } from '@shared/types'
import { hasBlob, readBlob, readJson, writeBlob, writeJson } from '../vault'

const P12 = 'cert/signer.p12'
const META = 'cert/meta.json'
interface Meta { password: string; imported: boolean }

async function profile(): Promise<Profile> {
  return readJson<Profile>('profile.json', { name: '', email: '', initials: '', theme: 'system' })
}

export function certInfoOf(cert: forge.pki.Certificate): CertInfo {
  const attrs = (a: forge.pki.CertificateField[]): string =>
    a.map((x) => `${x.shortName ?? x.name}=${x.value}`).join(', ')
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()
  const fp = forge.md.sha256.create().update(der).digest().toHex()
  return {
    subject: attrs(cert.subject.attributes),
    issuer: attrs(cert.issuer.attributes),
    serial: cert.serialNumber,
    validFrom: cert.validity.notBefore.toISOString(),
    validTo: cert.validity.notAfter.toISOString(),
    fingerprint: fp.match(/.{2}/g)!.join(':').toUpperCase(),
    selfSigned: cert.subject.hash === cert.issuer.hash
  }
}

export function commonName(cert: forge.pki.Certificate): string {
  return String(cert.subject.getField('CN')?.value ?? 'Unknown')
}

export async function generateCert(): Promise<void> {
  const p = await profile()
  const keys = forge.pki.rsa.generateKeyPair({ bits: 3072, e: 0x10001 })
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01' + randomBytes(15).toString('hex')
  cert.validity.notBefore = new Date()
  cert.validity.notAfter = new Date()
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 10)
  const attrs: forge.pki.CertificateField[] = [{ name: 'commonName', value: p.name || 'SignKit User' }]
  if (p.email) attrs.push({ name: 'emailAddress', value: p.email })
  attrs.push({ name: 'organizationName', value: 'SignKit (self-signed)' })
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'extKeyUsage', emailProtection: true },
    ...(p.email ? [{ name: 'subjectAltName', altNames: [{ type: 1, value: p.email }] }] : []),
    { name: 'subjectKeyIdentifier' }
  ])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  const password = randomBytes(24).toString('base64url')
  const asn = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' })
  await writeBlob(P12, Buffer.from(forge.asn1.toDer(asn).getBytes(), 'binary'))
  await writeJson<Meta>(META, { password, imported: false })
}

function parseP12(buf: Buffer, password: string): { key: forge.pki.PrivateKey; certs: forge.pki.Certificate[] } {
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(buf.toString('binary')), password)
  const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []
  const keyBags2 = p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []
  const key = [...keyBags, ...keyBags2].find((b) => b.key)?.key
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => !!c)
  if (!key || !certs.length) throw new Error('The file has no private key or certificate')
  return { key, certs }
}

/** Ensure a cert exists; returns P12 bytes + password. */
export async function getSigner(): Promise<{ p12: Buffer; password: string; cert: forge.pki.Certificate }> {
  if (!(await hasBlob(P12)) || !(await hasBlob(META))) await generateCert()
  const meta = await readJson<Meta>(META, { password: '', imported: false })
  const p12 = await readBlob(P12)
  const { certs, key } = parseP12(p12, meta.password)
  // signer cert = the one matching the key
  const pub = forge.pki.setRsaPublicKey((key as forge.pki.rsa.PrivateKey).n, (key as forge.pki.rsa.PrivateKey).e)
  const pem = forge.pki.publicKeyToPem(pub)
  const cert = certs.find((c) => forge.pki.publicKeyToPem(c.publicKey) === pem) ?? certs[0]
  return { p12, password: meta.password, cert }
}

export async function certInfo(): Promise<CertInfo> {
  return certInfoOf((await getSigner()).cert)
}

export async function importCert(data: Uint8Array, password: string): Promise<CertInfo> {
  let parsed
  try {
    parsed = parseP12(Buffer.from(data), password)
  } catch (e) {
    throw new Error(/mac|password|Invalid/i.test(String((e as Error).message)) ? 'Wrong password or unsupported file' : (e as Error).message)
  }
  const newPass = randomBytes(24).toString('base64url')
  const asn = forge.pkcs12.toPkcs12Asn1(parsed.key as forge.pki.rsa.PrivateKey, parsed.certs, newPass, { algorithm: '3des' })
  await writeBlob(P12, Buffer.from(forge.asn1.toDer(asn).getBytes(), 'binary'))
  await writeJson<Meta>(META, { password: newPass, imported: true })
  return certInfo()
}

export async function exportPublicPem(): Promise<string> {
  return forge.pki.certificateToPem((await getSigner()).cert)
}
