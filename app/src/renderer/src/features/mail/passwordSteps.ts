// Step-by-step setup for the "App password" tab, per mail preset.
// Text supports **bold** and `code`.
export interface PwStep { text: string; link?: { label: string; url: string } }
export interface PwGuide { title: string; steps: PwStep[] }

const GOOGLE: PwGuide = {
  title: 'Create a Google app password (about 2 minutes)',
  steps: [
    { text: 'Turn on **2-Step Verification** for your Google account. App passwords only appear once it is on.', link: { label: 'Open 2-Step Verification', url: 'https://myaccount.google.com/signinoptions/twosv' } },
    { text: 'Open **App passwords**. Sign in again if Google asks.', link: { label: 'Open App passwords', url: 'https://myaccount.google.com/apppasswords' } },
    { text: 'Type a name such as `SignKit` and click **Create**.' },
    { text: 'Copy the **16-character password** Google shows (spaces don’t matter) and paste it in the **App password** field below. Google shows it only once.' },
    { text: 'If App passwords is missing: work and school accounts need the admin to allow it. Use **Sign in with Google** instead.', link: { label: 'Google help', url: 'https://support.google.com/accounts/answer/185833' } }
  ]
}

const MICROSOFT_PERSONAL: PwGuide = {
  title: 'Create an Outlook / Hotmail app password',
  steps: [
    { text: 'Turn on **Two-step verification** for your Microsoft account.', link: { label: 'Open security settings', url: 'https://account.microsoft.com/security' } },
    { text: 'Go to **Advanced security options** → **App passwords** → **Create a new app password**.', link: { label: 'Open app passwords', url: 'https://account.live.com/proofs/AppPassword' } },
    { text: 'Copy the password Microsoft shows and paste it in the **App password** field below.' },
    { text: 'Note: Microsoft is phasing out passwords for Outlook.com mail apps. If sending fails, use **Sign in with Microsoft**.', link: { label: 'Microsoft help', url: 'https://support.microsoft.com/account-billing/how-to-get-and-use-app-passwords-5896ed9b-4263-e681-128a-a6f2979a7944' } }
  ]
}

export const PASSWORD_GUIDES: Record<string, PwGuide> = {
  gmail: GOOGLE,
  gworkspace: {
    ...GOOGLE,
    title: 'Create a Google Workspace app password',
    steps: [
      { text: 'Your admin must allow 2-Step Verification (Admin console → Security → Authentication). If app passwords are blocked, use **Sign in with Google**.', link: { label: 'Admin help', url: 'https://support.google.com/a/answer/175197' } },
      ...GOOGLE.steps.slice(0, 4)
    ]
  },
  outlook: MICROSOFT_PERSONAL,
  m365: {
    title: 'Microsoft 365 work or school account',
    steps: [
      { text: 'Your admin must turn on **Authenticated SMTP** for your mailbox (Microsoft 365 admin center → Users → your user → Mail → Manage email apps).', link: { label: 'Admin guide', url: 'https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission' } },
      { text: 'If your account uses multi-factor sign-in, create an app password under **Security info** → **Add sign-in method** → **App password**. (Only available if your admin allows it.)', link: { label: 'Open Security info', url: 'https://mysignins.microsoft.com/security-info' } },
      { text: 'Paste it in the **App password** field below. Otherwise enter your normal password.' },
      { text: 'Many organisations block both. In that case use **Sign in with Microsoft**.' }
    ]
  },
  yahoo: {
    title: 'Create a Yahoo app password',
    steps: [
      { text: 'Open **Account security** in Yahoo and sign in.', link: { label: 'Open Account security', url: 'https://login.yahoo.com/account/security' } },
      { text: 'Click **Generate app password** (or **Manage app passwords**).', link: { label: 'Open app passwords', url: 'https://login.yahoo.com/account/security/app-passwords' } },
      { text: 'Enter a name such as `SignKit` and click **Generate password**.' },
      { text: 'Copy the password and paste it in the **App password** field below.' }
    ]
  },
  icloud: {
    title: 'Create an iCloud app-specific password',
    steps: [
      { text: 'Your Apple Account needs **two-factor authentication** (on by default for most accounts).' },
      { text: 'Sign in at **account.apple.com** and open **Sign-In and Security** → **App-Specific Passwords**.', link: { label: 'Open Apple Account', url: 'https://account.apple.com/account/manage' } },
      { text: 'Click **+**, name it `SignKit` and click **Create**.' },
      { text: 'Paste the password below. Use your full **@icloud.com** address as the email (not a different Apple ID email).', link: { label: 'Apple help', url: 'https://support.apple.com/en-us/102654' } }
    ]
  },
  zoho: {
    title: 'Set up Zoho Mail',
    steps: [
      { text: 'In Zoho Mail open **Settings** → **Mail Accounts** → **IMAP** and tick **IMAP Access**.', link: { label: 'Open Zoho Mail', url: 'https://mail.zoho.com/zm/#settings/all/mailaccounts' } },
      { text: 'If two-factor sign-in is on, open **My Account** → **Security** → **App Passwords** → **Generate New Password**.', link: { label: 'Open app passwords', url: 'https://accounts.zoho.com/home#security/app_password' } },
      { text: 'Paste the app password below (or your normal password if 2FA is off).' },
      { text: 'Accounts in India, EU or Australia use a different server: change `.com` to `.in`, `.eu` or `.com.au` in the server fields.', link: { label: 'Zoho server list', url: 'https://www.zoho.com/mail/help/zoho-smtp.html' } }
    ]
  },
  aol: {
    title: 'Create an AOL app password',
    steps: [
      { text: 'Open **Account security** in AOL and sign in.', link: { label: 'Open Account security', url: 'https://login.aol.com/account/security' } },
      { text: 'Click **Generate app password**, choose **Other app** and enter `SignKit`.' },
      { text: 'Click **Generate** and paste the password in the **App password** field below.' }
    ]
  },
  gmx: {
    title: 'Allow mail apps in GMX',
    steps: [
      { text: 'Log in to GMX webmail and open **Settings** (gear icon) → **POP3 & IMAP**.', link: { label: 'Open GMX', url: 'https://www.gmx.com' } },
      { text: 'Tick **Enable POP3 and IMAP access** and click **Save**.', link: { label: 'GMX help', url: 'https://support.gmx.com/pop-imap/toggle.html' } },
      { text: 'Enter your normal GMX password below. If you use two-factor sign-in, create an **application-specific password** in GMX security settings and use that instead.' }
    ]
  },
  mailcom: {
    title: 'Allow mail apps in Mail.com',
    steps: [
      { text: 'Log in to Mail.com and open **Settings** → **POP3 & IMAP**.', link: { label: 'Open Mail.com', url: 'https://www.mail.com' } },
      { text: 'Tick **Enable POP3 and IMAP access** and save. On some free accounts this needs a premium plan.', link: { label: 'Mail.com help', url: 'https://support.mail.com/pop-imap/imap/server.html' } },
      { text: 'Enter your Mail.com password below.' }
    ]
  },
  yandex: {
    title: 'Create a Yandex app password',
    steps: [
      { text: 'In Yandex Mail open **Settings** → **Email clients** and tick **From the imap.yandex.com server via IMAP** and the **App passwords and OAuth tokens** option.', link: { label: 'Open mail client settings', url: 'https://mail.yandex.com/#setup/client' } },
      { text: 'Open **Yandex ID** → **Security** → **App passwords** → **Create an app password** → **Mail**.', link: { label: 'Open app passwords', url: 'https://id.yandex.com/security/app-passwords' } },
      { text: 'Name it `SignKit`, then paste the password in the **App password** field below.' }
    ]
  },
  proton: {
    title: 'Use Proton Mail Bridge',
    steps: [
      { text: 'Proton Bridge needs a paid Proton plan (Mail Plus, Unlimited or a business plan).' },
      { text: 'Download and install **Proton Mail Bridge** on this computer, then sign in to it.', link: { label: 'Download Bridge', url: 'https://proton.me/mail/bridge' } },
      { text: 'In Bridge click your account → **Mailbox details** (or **Configure email client**).' },
      { text: 'Copy the **username** and **password** Bridge shows (not your Proton password) into the fields below. Keep Bridge running while SignKit sends.' }
    ]
  },
  fastmail: {
    title: 'Create a Fastmail app password',
    steps: [
      { text: 'Open **Settings** → **Privacy & Security** → **Manage app passwords and access**.', link: { label: 'Open Fastmail settings', url: 'https://app.fastmail.com/settings/security/integrations' } },
      { text: 'Click **New app password**, name it `SignKit` and choose access **Mail (IMAP/POP/SMTP)**.' },
      { text: 'Click **Generate password** and paste it in the **App password** field below.', link: { label: 'Fastmail help', url: 'https://www.fastmail.help/hc/en-us/articles/360058752854' } }
    ]
  },
  brevo: {
    title: 'Get your Brevo SMTP key',
    steps: [
      { text: 'Create a free Brevo account (about 300 emails a day) and verify your sender email.', link: { label: 'Open Brevo', url: 'https://app.brevo.com' } },
      { text: 'Open **Settings** → **SMTP & API** → **SMTP** tab.', link: { label: 'Open SMTP & API', url: 'https://app.brevo.com/settings/keys/smtp' } },
      { text: 'Copy your **SMTP login** (looks like `xxxx@smtp-brevo.com`) into the username field.' },
      { text: 'Click **Generate a new SMTP key**, copy it and paste it in the **SMTP key** field below.' },
      { text: 'Brevo only sends. Signed replies still arrive through the signing link.' }
    ]
  },
  smtp2go: {
    title: 'Create an SMTP2GO user',
    steps: [
      { text: 'Create a free SMTP2GO account (1,000 emails a month) and verify your sender email or domain.', link: { label: 'Open SMTP2GO', url: 'https://app.smtp2go.com' } },
      { text: 'Open **Sending** → **SMTP Users** → **Add SMTP User**.', link: { label: 'Open SMTP users', url: 'https://app.smtp2go.com/settings/users/' } },
      { text: 'Choose a username and password, then enter the same values below.' }
    ]
  },
  mailjet: {
    title: 'Get your Mailjet keys',
    steps: [
      { text: 'Create a free Mailjet account (200 emails a day) and add your sender address under **Senders & Domains**.', link: { label: 'Open Mailjet', url: 'https://app.mailjet.com' } },
      { text: 'Open **Account settings** → **API Key Management**.', link: { label: 'Open API keys', url: 'https://app.mailjet.com/account/apikeys' } },
      { text: 'Paste the **API Key** as the username and the **Secret Key** as the password below.' }
    ]
  },
  resend: {
    title: 'Get your Resend API key',
    steps: [
      { text: 'Create a free Resend account (3,000 emails a month).', link: { label: 'Open Resend', url: 'https://resend.com/signup' } },
      { text: 'Add and verify your domain under **Domains** (add the DNS records Resend shows). Without a verified domain you can only send to your own address.', link: { label: 'Open Domains', url: 'https://resend.com/domains' } },
      { text: 'Open **API Keys** → **Create API Key**, give it **Sending access** and copy the key (starts with `re_`).', link: { label: 'Open API keys', url: 'https://resend.com/api-keys' } },
      { text: 'Paste the key in the **API key** field below and use an email address on your verified domain.' }
    ]
  },
  custom: {
    title: 'Use any email provider',
    steps: [
      { text: 'Find your provider’s **SMTP server**, **port** and **security** (SSL/TLS or STARTTLS). Search “<provider> SMTP settings” or ask your IT team.' },
      { text: 'Port **465** = SSL/TLS, port **587** = STARTTLS. Fill these in the server fields below.' },
      { text: 'Optional: add the **IMAP** server so SignKit can also read replies.' },
      { text: 'If your account uses two-factor sign-in, you usually need an **app password** from the provider’s security settings instead of your normal password.' }
    ]
  }
}
