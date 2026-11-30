// Email provider presets. Shared shape is also sent to the renderer via 'mail:presets'.
export type PresetCategory = 'personal' | 'work' | 'free-relay' | 'custom'

export interface ServerSettings {
  host: string
  port: number
  secure: boolean
}

export interface MailPreset {
  key: string
  name: string
  category: PresetCategory
  smtp: ServerSettings
  imap?: ServerSettings
  help: string
  helpUrl?: string
  supportsOAuth?: 'google' | 'microsoft'
  /** Fixed username (e.g. Resend uses "resend"). */
  username?: string
  /** Label for the password field. */
  passwordLabel?: string
  /** Sends over the provider's HTTPS API instead of SMTP (only an API key is needed). */
  api?: 'resend'
  color: string
}

export const PRESETS: MailPreset[] = [
  {
    key: 'gmail', name: 'Gmail', category: 'personal', color: '#EA4335',
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    help: 'Requires 2-Step Verification. Create an App Password and paste it here (not your normal password), or use Sign in with Google.',
    helpUrl: 'https://myaccount.google.com/apppasswords', supportsOAuth: 'google', passwordLabel: 'App password'
  },
  {
    key: 'outlook', name: 'Outlook.com / Hotmail / Live', category: 'personal', color: '#0078D4',
    smtp: { host: 'smtp-mail.outlook.com', port: 587, secure: false },
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    help: 'Use an app password (Security → Advanced security options), or use Sign in with Microsoft.',
    helpUrl: 'https://account.live.com/proofs/AppPassword', supportsOAuth: 'microsoft', passwordLabel: 'App password'
  },
  {
    key: 'yahoo', name: 'Yahoo Mail', category: 'personal', color: '#6001D2',
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
    imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
    help: 'Generate an app password in Yahoo Account Security and use it here.',
    helpUrl: 'https://login.yahoo.com/account/security/app-passwords', passwordLabel: 'App password'
  },
  {
    key: 'icloud', name: 'iCloud Mail', category: 'personal', color: '#3693F3',
    smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
    imap: { host: 'imap.mail.me.com', port: 993, secure: true },
    help: 'Create an app-specific password at appleid.apple.com. Username is your full iCloud address.',
    helpUrl: 'https://support.apple.com/en-us/102654', passwordLabel: 'App-specific password'
  },
  {
    key: 'zoho', name: 'Zoho Mail', category: 'personal', color: '#E42527',
    smtp: { host: 'smtp.zoho.com', port: 465, secure: true },
    imap: { host: 'imap.zoho.com', port: 993, secure: true },
    help: 'Enable IMAP access in Zoho settings. With 2FA use an app password. India region: use smtp.zoho.in / imap.zoho.in.',
    helpUrl: 'https://www.zoho.com/mail/help/zoho-smtp.html'
  },
  {
    key: 'aol', name: 'AOL Mail', category: 'personal', color: '#31459B',
    smtp: { host: 'smtp.aol.com', port: 465, secure: true },
    imap: { host: 'imap.aol.com', port: 993, secure: true },
    help: 'Generate an app password in AOL Account Security.',
    helpUrl: 'https://login.aol.com/account/security', passwordLabel: 'App password'
  },
  {
    key: 'gmx', name: 'GMX', category: 'personal', color: '#1C449B',
    smtp: { host: 'mail.gmx.com', port: 587, secure: false },
    imap: { host: 'imap.gmx.com', port: 993, secure: true },
    help: 'Enable "POP3/IMAP access" in GMX settings first.',
    helpUrl: 'https://support.gmx.com/pop-imap/toggle.html'
  },
  {
    key: 'mailcom', name: 'Mail.com', category: 'personal', color: '#004788',
    smtp: { host: 'smtp.mail.com', port: 587, secure: false },
    imap: { host: 'imap.mail.com', port: 993, secure: true },
    help: 'Enable POP3/IMAP access in Mail.com settings (may require a premium plan).',
    helpUrl: 'https://support.mail.com/pop-imap/imap/server.html'
  },
  {
    key: 'yandex', name: 'Yandex Mail', category: 'personal', color: '#FC3F1D',
    smtp: { host: 'smtp.yandex.com', port: 465, secure: true },
    imap: { host: 'imap.yandex.com', port: 993, secure: true },
    help: 'Allow mail clients in Yandex settings and create an app password.',
    helpUrl: 'https://yandex.com/support/id/authorization/app-passwords.html', passwordLabel: 'App password'
  },
  {
    key: 'proton', name: 'Proton Mail (Bridge)', category: 'personal', color: '#6D4AFF',
    smtp: { host: '127.0.0.1', port: 1025, secure: false },
    imap: { host: '127.0.0.1', port: 1143, secure: false },
    help: 'Install and run Proton Mail Bridge (paid plans). Use the username and password shown in Bridge.',
    helpUrl: 'https://proton.me/mail/bridge', passwordLabel: 'Bridge password'
  },
  {
    key: 'fastmail', name: 'Fastmail', category: 'personal', color: '#0067B9',
    smtp: { host: 'smtp.fastmail.com', port: 465, secure: true },
    imap: { host: 'imap.fastmail.com', port: 993, secure: true },
    help: 'Create an app password in Settings → Privacy & Security.',
    helpUrl: 'https://www.fastmail.help/hc/en-us/articles/360058752854', passwordLabel: 'App password'
  },
  {
    key: 'm365', name: 'Microsoft 365 (work/school)', category: 'work', color: '#D83B01',
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    help: 'Your admin must allow "Authenticated SMTP". Use an app password, or use Sign in with Microsoft.',
    helpUrl: 'https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission',
    supportsOAuth: 'microsoft'
  },
  {
    key: 'gworkspace', name: 'Google Workspace', category: 'work', color: '#34A853',
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    help: 'Use Sign in with Google, or 2-Step Verification plus an App Password.',
    helpUrl: 'https://myaccount.google.com/apppasswords', supportsOAuth: 'google', passwordLabel: 'App password'
  },
  {
    key: 'brevo', name: 'Brevo', category: 'free-relay', color: '#0B996E',
    smtp: { host: 'smtp-relay.brevo.com', port: 587, secure: false },
    help: 'Free ~300 emails/day. Use your SMTP login and SMTP key from Brevo → SMTP & API. Send-only: import replies manually.',
    helpUrl: 'https://app.brevo.com/settings/keys/smtp', passwordLabel: 'SMTP key'
  },
  {
    key: 'smtp2go', name: 'SMTP2GO', category: 'free-relay', color: '#2E7BCF',
    smtp: { host: 'mail.smtp2go.com', port: 2525, secure: false },
    help: 'Free 1,000 emails/month. Create an SMTP user in SMTP2GO. Send-only: import replies manually.',
    helpUrl: 'https://app.smtp2go.com/settings/users/'
  },
  {
    key: 'mailjet', name: 'Mailjet', category: 'free-relay', color: '#FEBE00',
    smtp: { host: 'in-v3.mailjet.com', port: 587, secure: false },
    help: 'Free 6,000 emails/month (200/day). Username = API key, password = secret key. Send-only.',
    helpUrl: 'https://app.mailjet.com/account/apikeys', passwordLabel: 'Secret key'
  },
  {
    key: 'resend', name: 'Resend', category: 'free-relay', color: '#111111',
    smtp: { host: 'smtp.resend.com', port: 465, secure: true },
    help: 'Free 3,000 emails/month. Just paste your API key - no SMTP needed. The email address must be on a domain you verified in Resend (onboarding@resend.dev can only send to your own address). Send-only.',
    helpUrl: 'https://resend.com/api-keys', username: 'resend', passwordLabel: 'API key', api: 'resend'
  },
  {
    key: 'custom', name: 'Custom / my own mail server', category: 'custom', color: '#6B7280',
    smtp: { host: '', port: 587, secure: false },
    imap: { host: '', port: 993, secure: true },
    help: 'Enter the SMTP (and optionally IMAP) settings from your provider or IT team.'
  }
]

export function getPreset(key: string): MailPreset | undefined {
  return PRESETS.find((p) => p.key === key)
}
