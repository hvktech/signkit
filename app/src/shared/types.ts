// Shared domain types used by main, preload and renderer.

export type FieldType =
  | 'signature' | 'initials' | 'name' | 'email' | 'date' | 'text' | 'checkbox' | 'dropdown'
  | 'radio' | 'number' | 'formula' | 'attachment'

export type ValidationKind = 'none' | 'email' | 'number' | 'date' | 'regex'
export interface FieldValidation {
  kind: ValidationKind
  pattern?: string // regex source, for kind 'regex'
  minLength?: number
  maxLength?: number
  min?: number // number fields / kind 'number'
  max?: number
  message?: string // custom error message
}
/** Show this field only when another field's value equals `equals` (checkbox: 'true'/'false'). */
export interface FieldCondition { fieldId: string; equals: string }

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
  options?: string[] // dropdown, radio
  value?: string // attachment: data URL with ';name=<uriencoded>' param
  validation?: FieldValidation
  formula?: string // formula fields: e.g. "{Qty} * {Price}" (labels in braces)
  showIf?: FieldCondition // text value, 'true'/'false' for checkbox, data-URL PNG for signature/initials
}

export type RecipientRole = 'signer' | 'approver' | 'viewer' | 'cc' | 'in-person'
export type RecipientStatus = 'pending' | 'sent' | 'viewed' | 'signed' | 'declined'

export interface Recipient {
  id: string
  name: string
  email: string
  role: RecipientRole
  order: number // signing order (1..n); equal numbers = parallel
  status: RecipientStatus
  color: string
  accessCode?: string // optional shared-secret the signer must enter (sender side; packages carry only a salted hash)
  signedAt?: string
  declineReason?: string
  verification?: RecipientVerification
}

export interface RecipientVerification {
  methods: string[] // e.g. ['Email delivery', 'Access code', 'Typed full name']
  typedName?: string
  at: string
}

export type EnvelopeStatus = 'draft' | 'sent' | 'completed' | 'declined' | 'voided' | 'expired'

export interface Envelope {
  id: string
  title: string
  message: string
  /** Custom email subject; defaults to the document title. */
  subject?: string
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
  sentAt?: string
  lastReminderAt?: string
  voidReason?: string
  completedAt?: string
}

export type AuditAction =
  | 'created' | 'sent' | 'reminded' | 'imported' | 'viewed' | 'signed' | 'declined'
  | 'completed' | 'voided' | 'downloaded' | 'sealed' | 'mail-received'
  | 'expired' | 'corrected' | 'resent' | 'approved' | 'verified' | 'exported'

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

/** A finished item kept in the vault: a completed/declined/voided/expired envelope, or a self-signed document. */
export interface HistoryRecord {
  id: string
  kind: 'envelope' | 'self-sign'
  title: string
  status: EnvelopeStatus
  createdAt: string
  finishedAt: string
  parties: string[] // "Name <email>"
  hasFinal: boolean
  sizeBytes: number
}
