// Shared domain types used by main, preload and renderer.

export type FieldType =
  | 'signature' | 'initials' | 'name' | 'email' | 'date' | 'text' | 'checkbox' | 'dropdown'

export interface Field {
  id: string
  type: FieldType
  recipientId: string
  page: number // 0-based
  // PDF user-space units, origin bottom-left (pdf-lib convention)
  x: number
  y: number
  width: number
  height: number
  required: boolean
  label?: string
  options?: string[] // dropdown
  value?: string // text value, 'true'/'false' for checkbox, data-URL PNG for signature/initials
}

export type RecipientRole = 'signer' | 'approver' | 'cc'
export type RecipientStatus = 'pending' | 'sent' | 'viewed' | 'signed' | 'declined'

export interface Recipient {
  id: string
  name: string
  email: string
  role: RecipientRole
  order: number // signing order (1..n); equal numbers = parallel
  status: RecipientStatus
  color: string
  accessCode?: string // optional shared-secret the signer must enter
  signedAt?: string
  declineReason?: string
}

export type EnvelopeStatus = 'draft' | 'sent' | 'completed' | 'declined' | 'voided' | 'expired'

export interface Envelope {
  id: string
  title: string
  message: string
  status: EnvelopeStatus
  createdAt: string
  updatedAt: string
  expiresAt?: string
  reminderDays?: number
  senderName: string
  senderEmail: string
  mailAccountId?: string
  recipients: Recipient[]
  fields: Field[]
  originalHash: string // SHA-256 of the original PDF
  currentHash: string
  pageCount: number
  isTemplate?: boolean
}

export type AuditAction =
  | 'created' | 'sent' | 'reminded' | 'imported' | 'viewed' | 'signed' | 'declined'
  | 'completed' | 'voided' | 'downloaded' | 'sealed' | 'mail-received'

export interface AuditEvent {
  id: string
  envelopeId: string
  at: string // ISO UTC
  action: AuditAction
  actor: string // name <email> or 'system'
  detail?: string
  docHash?: string
  prevHash: string // hash of previous event (hash chain)
  hash: string // sha256(prevHash + JSON of this event without hash)
}

export type MailAuth = 'password' | 'oauth-google' | 'oauth-microsoft'

export interface MailAccount {
  id: string
  label: string
  provider: string // preset key, e.g. 'gmail', 'outlook', 'custom'
  fromName: string
  email: string
  auth: MailAuth
  smtp: { host: string; port: number; secure: boolean }
  imap?: { host: string; port: number; secure: boolean }
  username: string
  // secrets (password / refresh token) are stored encrypted separately, never sent to renderer
  hasSecret: boolean
  isDefault?: boolean
}

export interface Profile {
  name: string
  email: string
  initials: string
  savedSignature?: string // data-URL PNG
  savedInitials?: string
  theme: 'system' | 'light' | 'dark'
}

export interface CertInfo {
  subject: string
  issuer: string
  serial: string
  validFrom: string
  validTo: string
  fingerprint: string
  selfSigned: boolean
}

export interface SignatureVerification {
  signed: boolean
  signatures: {
    signer: string
    signedAt?: string
    intact: boolean // document bytes covered by signature unchanged
    coversWholeDocument: boolean
    certificate?: CertInfo
    error?: string
  }[]
}

/** The portable package emailed to signers: a .signkit file (zip) containing envelope.json + document.pdf. */
export interface SignPackageManifest {
  format: 'signkit-envelope'
  version: 1
  envelope: Envelope
  forRecipientId: string
  replyTo: string
}
