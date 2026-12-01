// Guided "Sign in with Google / Microsoft" setup: step-by-step client registration + sign-in button.
import { useEffect, useState } from 'react'
import { ExternalLink, KeyRound, Copy, CheckCircle2 } from 'lucide-react'
import { Button, Input, Field, toast } from '../../components/ui'

export type OAuthKind = 'google' | 'microsoft'
export const providerName = (p: OAuthKind): string => (p === 'google' ? 'Google' : 'Microsoft')

const open = (url: string): void => { window.api.invoke('shell:openExternal', url).catch(toast.error) }

function Code({ children }: { children: string }) {
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(children).then(() => toast.ok('Copied'), () => {})}
      className="inline-flex items-center gap-1 rounded bg-sunken px-1.5 py-0.5 font-mono text-[11px] text-ink hover:bg-line"
      title="Copy" aria-label={`Copy ${children}`}
    >
      {children}<Copy className="size-3 text-muted" />
    </button>
  )
}

export function Step({ n, children, link }: { n: number; children: React.ReactNode; link?: { label: string; url: string } }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">{n}</span>
      <div className="flex-1 text-[13px] text-muted">
        {children}
        {link && (
          <button type="button" onClick={() => open(link.url)}
            className="ml-1.5 inline-flex items-center gap-1 font-medium text-accent hover:underline">
            {link.label} <ExternalLink className="size-3" />
          </button>
        )}
      </div>
    </li>
  )
}

function GoogleSteps() {
  return (
    <ol className="flex flex-col gap-2.5">
      <Step n={1} link={{ label: 'Open Google Cloud', url: 'https://console.cloud.google.com/projectcreate' }}>
        Create a Google Cloud project (any name, e.g. "SignKit").
      </Step>
      <Step n={2} link={{ label: 'Enable Gmail API', url: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com' }}>
        Enable the <b className="text-ink">Gmail API</b> for that project.
      </Step>
      <Step n={3} link={{ label: 'Open consent screen', url: 'https://console.cloud.google.com/auth/overview' }}>
        Set up the OAuth consent screen: user type <b className="text-ink">External</b>, then under Audience add your own address as a <b className="text-ink">Test user</b>. Add scope <Code>https://mail.google.com/</Code>.
      </Step>
      <Step n={4} link={{ label: 'Create OAuth client', url: 'https://console.cloud.google.com/auth/clients/create' }}>
        Create an OAuth client of type <b className="text-ink">Desktop app</b>.
      </Step>
      <Step n={5}>Copy the <b className="text-ink">Client ID</b> and <b className="text-ink">Client secret</b> into the fields below.</Step>
    </ol>
  )
}

function MicrosoftSteps() {
  return (
    <ol className="flex flex-col gap-2.5">
      <Step n={1} link={{ label: 'Open Azure portal', url: 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade' }}>
        Go to <b className="text-ink">App registrations</b> → <b className="text-ink">New registration</b>.
      </Step>
      <Step n={2}>
        Supported account types: <b className="text-ink">Personal Microsoft accounts and work/school accounts</b>. Redirect URI: platform <b className="text-ink">Mobile and desktop applications</b>, value <Code>http://localhost</Code>.
      </Step>
      <Step n={3}>
        Under <b className="text-ink">API permissions</b> → Add → Microsoft Graph (delegated): <Code>IMAP.AccessAsUser.All</Code> <Code>SMTP.Send</Code> <Code>offline_access</Code>.
      </Step>
      <Step n={4}>Copy the <b className="text-ink">Application (client) ID</b> from Overview into the field below. No client secret is needed.</Step>
    </ol>
  )
}

export function OAuthSetup({
  provider, busy, reconnectEmail, onSignIn
}: {
  provider: OAuthKind
  busy: boolean
  reconnectEmail?: string
  onSignIn: (clientId: string, clientSecret?: string) => void
}) {
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [saved, setSaved] = useState<{ clientId: string; hasSecret: boolean } | null>(null)

  useEffect(() => {
    let live = true
    setClientId(''); setClientSecret(''); setSaved(null)
    window.api.invoke<{ clientId: string; hasSecret: boolean } | null>('mail:oauthClient', provider)
      .then((c) => { if (live && c) { setSaved(c); setClientId(c.clientId) } })
      .catch(() => {})
    return () => { live = false }
  }, [provider])

  const usingSaved = !!saved && clientId.trim() === saved.clientId
  const needSecret = provider === 'google' && !clientSecret && !(usingSaved && saved?.hasSecret)
  const name = providerName(provider)

  return (
    <div className="flex flex-col gap-4">
      {usingSaved ? (
        <div className="flex items-start gap-2 rounded-lg bg-ok/10 px-3 py-2 text-[13px] text-muted">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
          <span>Using your saved {name} app setup. Just click the button below{reconnectEmail ? ` and sign in as ${reconnectEmail}` : ''}.</span>
        </div>
      ) : (
        <div className="rounded-lg border border-line px-3 py-3">
          <p className="mb-3 text-[13px] font-medium text-ink">One-time setup (about 5 minutes)</p>
          {provider === 'google' ? <GoogleSteps /> : <MicrosoftSteps />}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={provider === 'google' ? 'Client ID' : 'Application (client) ID'}>
          <Input value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off"
            placeholder={provider === 'google' ? '…apps.googleusercontent.com' : '00000000-0000-0000-0000-000000000000'} />
        </Field>
        {provider === 'google' && (
          <Field label="Client secret" hint={usingSaved && saved?.hasSecret ? 'Saved. Leave blank to keep it' : undefined}>
            <Input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} autoComplete="off"
              placeholder={usingSaved && saved?.hasSecret ? '••••••••' : 'GOCSPX-…'} />
          </Field>
        )}
      </div>

      <div className="flex flex-col items-start gap-1.5">
        <Button variant="primary" size="lg" icon={<KeyRound className="size-4" />} loading={busy}
          disabled={!clientId.trim() || needSecret || busy}
          onClick={() => onSignIn(clientId.trim(), clientSecret.trim() || undefined)}>
          Sign in with {name}
        </Button>
        <p className="text-xs text-muted">
          {busy ? 'Finish signing in in your browser. This waits up to 5 minutes.'
            : 'Opens your browser. Only a refresh token is stored, encrypted on this computer.'}
        </p>
      </div>
    </div>
  )
}
