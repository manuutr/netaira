import { useEffect, useState } from 'react'
import { toast } from '../../lib/notify'
import type { SettingsPatch } from '@shared/types'
import type { InstallerAction, UpdateStatus } from '@shared/privacy'
import { Button, Input, Segmented } from '../../design'
import { notifyError } from '../../lib/connect'
import { useUi } from '../../store'
import { usePrivacy } from '../privacy/store'
import { Managed } from '../trust/Managed'
import { useLocks } from '../trust/store'
import { RowEnd, Row, Section, Toggle } from './parts'
import { fmtWhen } from '../../lib/time'
import { GlassAccordion, GlassAccordionContent, GlassAccordionItem, GlassAccordionTrigger } from '../../components/liquid-glass/glass-accordion'
import { orSay } from '../../lib/report'

/** Updates and privacy choices apply immediately. */

const when = (t: number) => fmtWhen(t)

export function updateLine(u: UpdateStatus): string {
  const s = u.state
  switch (s.kind) {
    case 'off':
      return s.reason === 'policy' ? 'Update checks are turned off by the team policy.' : s.reason === 'dev' ? 'Development build: no update checks.' : s.reason === 'consent' ? 'Not checked yet.' : 'Automatic checks are off.'
    case 'idle':
      return u.lastCheckedAt ? `Up to date (checked ${when(u.lastCheckedAt)}).` : 'Not checked yet.'
    case 'checking':
      return 'Checking…'
    case 'current':
      return `Up to date (checked ${when(s.checkedAt)}).`
    case 'available':
      return s.installer ? `Netaira ${s.version} is available.` : `Netaira ${s.version} is available. Install it the way you installed Netaira.`
    case 'fetched':
      return `Netaira ${s.version} is downloaded and matches the release checksum. ${fetchedNext(s.action, s.file)}`
    case 'downloading':
      return `Downloading Netaira ${s.version}… ${s.percent}%`
    case 'ready':
      return `Netaira ${s.version} is ready. It installs when you quit Netaira.`
    case 'error':
      return s.during === 'download' ? `Could not download the update: ${s.message}` : `Could not check: ${s.message}`
  }
}

/** What happens next with a downloaded installer: Windows and macOS open it, Linux names the step. */
function fetchedNext(action: InstallerAction, file: string): string {
  if (action === 'install' && file.endsWith('.exe')) return 'Install now closes Netaira and updates it in its existing folder.'
  if (action === 'install') return 'Install closes Netaira and opens the installer.'
  if (file.endsWith('.deb')) return `It is in your Downloads folder. Install it with: sudo apt install ./${file}`
  if (file.endsWith('.rpm')) return `It is in your Downloads folder. Install it with: sudo dnf install ./${file}`
  return 'It is in your Downloads folder. Quit Netaira and run the new AppImage in place of this one.'
}

/**
 * What leaves this machine, what Aira gets and where secrets are kept: the Liquid Glass accordion's
 * question tiles, one open at a time. The wording is SECURITY.md's (promise 6), the assistant setup's
 * and the vault's own; this is their one place in Settings.
 */
const FACTS = [
  {
    value: 'leaves',
    question: 'What leaves this machine?',
    answer: 'Only update checks (which you can turn off), assistant requests to the provider you chose, and crash reports you opted into. Review assistant requests in What left this machine.'
  },
  {
    value: 'aira',
    question: 'What does Aira see?',
    answer: 'Requests go to the provider you chose with recognized secrets, device names and interface descriptions masked; network addresses and free-form notes can still reach the model.'
  },
  {
    value: 'keys',
    question: 'Where are keys kept?',
    answer:
      'Saved passwords, private keys, key passphrases, the API key, the folder-sync passphrase and terminal history are encrypted with one random data key (AES-256-GCM), sealed by the protection chosen in Security. Secrets are decrypted only in the main process and are never sent to this window or to Aira.'
  }
] as const

function PrivacyFacts(): React.JSX.Element {
  return (
    // Always shown, unlike tips: closed, they are three questions; the answers open on demand.
    <div data-privacy-facts className="pb-4">
      <GlassAccordion variant="tiles">
        {FACTS.map((f) => (
          <GlassAccordionItem key={f.value} value={f.value}>
            <GlassAccordionTrigger className="!text-sm !font-medium">{f.question}</GlassAccordionTrigger>
            <GlassAccordionContent className="!text-xs">{f.answer}</GlassAccordionContent>
          </GlassAccordionItem>
        ))}
      </GlassAccordion>
    </div>
  )
}

/** What did not happen, by action (`run`). One crash dump passes its own. */
const FAILED: Record<string, string> = {
  check: 'Could not check for updates',
  restart: 'Could not restart',
  fetch: 'Could not download the update',
  install: 'Could not install the update',
  test: 'Could not send a test crash report',
  'dumps-all': 'Could not delete the crash dumps'
}

const INSTALL_LABEL: Record<InstallerAction, string> = { install: 'Install now', show: 'Show in folder' }

export function PrivacyPanel(): React.JSX.Element {
  const settings = useUi((s) => s.settings)
  const { update, crash } = usePrivacy()
  const locks = useLocks()
  const [dsn, setDsn] = useState(settings?.crashReportDsn ?? '')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => void usePrivacy.getState().load(), [])
  useEffect(() => setDsn(settings?.crashReportDsn ?? ''), [settings?.crashReportDsn])
  if (!settings) return <></>

  const save = async (patch: SettingsPatch) => {
    try {
      useUi.getState().setSettings(await window.netaira.settings.update(patch))
      await usePrivacy.getState().load()
    } catch (e) {
      notifyError('Could not save that setting', e)
    }
  }
  const run = async (what: string, fn: () => Promise<void>, failed = FAILED[what] ?? 'Could not finish') => {
    setBusy(what)
    try {
      await fn()
    } catch (e) {
      notifyError(failed, e)
    } finally {
      setBusy(null)
    }
  }

  const checkNow = () =>
    run('check', async () => {
      const s = await window.netaira.updates.check()
      usePrivacy.setState({ update: s })
    })
  const restart = () =>
    run('restart', async () => {
      const r = await window.netaira.updates.restart()
      if (!r.ok && r.reason === 'sessions') toast(`${r.open} session${r.open === 1 ? ' is' : 's are'} open`, { description: 'Netaira never restarts with sessions open. The update installs when you quit.' })
    })
  const fetchUpdate = () =>
    run('fetch', async () => {
      usePrivacy.setState({ update: await window.netaira.updates.fetch() })
    })
  const installUpdate = () =>
    run('install', async () => {
      const r = await window.netaira.updates.install()
      if (r.ok) return
      if (r.reason === 'sessions') toast(`${r.open} session${r.open === 1 ? ' is' : 's are'} open`, { description: 'Installing closes Netaira. Close your sessions first.' })
      else if (r.reason === 'failed') toast.error('Could not open the installer', { description: r.message })
    })
  const testCrash = () =>
    run('test', async () => {
      const r = await window.netaira.crash.test()
      if (r.ok) toast.success('Test crash report sent', { description: r.id ? `Event ${r.id.slice(0, 8)}` : undefined })
      else toast.error('Test crash report not sent', { description: r.status ? `The server answered ${r.status}.` : 'Crash reports are off or the server cannot be reached.' })
    })
  const dumpAction = (id: string, send: boolean) =>
    run(id, async () => {
      if (send) {
        const r = await window.netaira.crash.sendDump(id)
        if (r.ok) toast.success('Crash dump sent')
        else if (r.reason !== 'cancelled') toast.error('Crash dump not sent')
      } else await window.netaira.crash.deleteDump(id)
      await usePrivacy.getState().refreshCrash()
    }, send ? 'Could not send the crash dump' : 'Could not delete the crash dump')

  const dsnValid = dsn.trim() === '' || /^https?:\/\/[A-Za-z0-9]{8,64}@[^\s/]+(\/[^\s]*)?\/\d+$/.test(dsn.trim())
  const commitDsn = () => {
    if (dsnValid && dsn.trim() !== settings.crashReportDsn) void save({ crashReportDsn: dsn.trim() })
  }
  const ready = update?.state.kind === 'ready'
  const fetched = update?.state.kind === 'fetched' ? update.state : null
  const offer = update?.state.kind === 'available' && update.state.installer ? update.state : null
  const retry = update?.state.kind === 'error' && update.state.during === 'download'
  return (
    <>
      <PrivacyFacts />
      <Section title="Updates" id="updates">
        <Row k="updateAutoCheck" essential label="Automatic checks" hint="Every six hours. GitHub sees your IP address and which version you download.">
          <RowEnd>
            {locks.updatesDisabled && <Managed what="Update checks" />}
            <Toggle label="Automatic checks" checked={settings.updateAutoCheck} disabled={locks.updatesDisabled} onChange={(v) => void save({ updateAutoCheck: v })} />
          </RowEnd>
        </Row>
        <Row k="updateChannel" label="Channel" hint="Beta gets new versions first, and every stable one too.">
          <div className="flex items-center gap-2">
            <Segmented
              label="Update channel"
              value={settings.updateChannel}
              onChange={(c) => void save({ updateChannel: c })}
              items={[
                { value: 'stable', label: 'Stable', disabled: !!locks.updateChannel || locks.updatesDisabled },
                { value: 'beta', label: 'Beta', disabled: !!locks.updateChannel || locks.updatesDisabled }
              ]}
            />
            {locks.updateChannel && <Managed what="The update channel" />}
          </div>
        </Row>
        <Row label="Status" hint={ready ? 'Restart works only with no session open.' : fetched?.action === 'install' ? 'Install works only with no session open.' : offer ? 'Downloads the update from GitHub and checks its checksum. You choose when to install.' : undefined}>
          <RowEnd>
            <span data-testid="update-status" className="mr-auto text-xs text-fg-muted">
              {update ? updateLine(update) : '…'}
            </span>
            {(offer || retry) && (
              <Button size="sm" disabled={busy === 'fetch'} onClick={() => void fetchUpdate()}>
                {retry ? 'Try again' : 'Update'}
              </Button>
            )}
            {fetched && (
              <Button size="sm" disabled={busy === 'install'} onClick={() => void installUpdate()}>
                {INSTALL_LABEL[fetched.action]}
              </Button>
            )}
            {(update?.state.kind === 'available' || update?.state.kind === 'fetched') && update.state.url && (
              <Button size="sm" variant="ghost" onClick={() => (update.state.kind === 'available' || update.state.kind === 'fetched') && update.state.url && void orSay('Could not open the link', window.netaira.links.open(update.state.url))}>
                Release notes
              </Button>
            )}
            <Button size="sm" disabled={locks.updatesDisabled || busy === 'check' || update?.state.kind === 'checking' || update?.state.kind === 'downloading'} onClick={() => void checkNow()}>
              Check now
            </Button>
            {ready && (
              <Button size="sm" disabled={busy === 'restart'} onClick={() => void restart()}>
                Restart and install
              </Button>
            )}
          </RowEnd>
        </Row>
      </Section>
      <Section title="Crash reports" id="crash">
        <Row k="crashReports" essential label="Send crash reports" hint="Sends scrubbed error reports. Device output, commands and identifying fields are removed.">
          <RowEnd>
            {locks.crashReportsDisabled && <Managed what="Crash reports" />}
            {settings.crashReports && !crash?.target && <span className="text-2xs text-warn">No server set: nothing is sent.</span>}
            <Toggle label="Send crash reports" checked={settings.crashReports} disabled={locks.crashReportsDisabled} onChange={(v) => void save({ crashReports: v })} />
          </RowEnd>
        </Row>
        <Row k="crashReportDsn" label="Server" hint={locks.crashReportDsn ? 'Set by the team policy.' : crash?.dsnSource === 'built-in' ? `Built into this release: ${crash.target}. A DSN here replaces it (self-hosted Sentry or GlitchTip).` : 'A Sentry or GlitchTip DSN: https://<key>@<host>/<project>.'}>
          {locks.crashReportDsn ? (
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-fg-muted">{crash?.target}</span>
              <Managed what="The crash-report server" />
            </div>
          ) : (
            // F15: applies on blur or Enter, like every other field; an invalid DSN is marked and not saved.
            <Input
              aria-label="Crash report DSN"
              value={dsn}
              onChange={(e) => setDsn(e.target.value)}
              onBlur={commitDsn}
              onKeyDown={(e) => e.key === 'Enter' && commitDsn()}
              placeholder={crash?.dsnSource === 'built-in' ? (crash.target ?? '') : 'https://…@sentry.example.com/1'}
              className="font-mono text-xs"
              aria-invalid={!dsnValid || undefined}
            />
          )}
        </Row>
        <Row label="Test" hint="Sends a made-up error through the same scrubbing. Nothing crashes.">
          <RowEnd>
            <Button size="sm" disabled={!crash?.enabled || busy === 'test'} onClick={() => void testCrash()}>
              Send a test crash
            </Button>
          </RowEnd>
        </Row>
        <Row
          essential={!!crash?.dumps.length}
          label="Native crash dumps"
          hint="Memory dumps can contain passwords and terminal output. Each upload needs your approval. Local copies expire after seven days."
        >
          {crash?.dumps.length ? (
            <div className="flex flex-col">
              <div className="flex h-7 items-center">
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="dumps-delete-all"
                  disabled={busy === 'dumps-all'}
                  onClick={() =>
                    void run('dumps-all', async () => {
                      await window.netaira.crash.deleteAllDumps()
                      await usePrivacy.getState().refreshCrash()
                    })
                  }
                >
                  Delete all
                </Button>
              </div>
              {crash.dumps.map((d) => (
                <div key={d.id} className="flex h-7 items-center gap-2 text-xs">
                  <span className="text-fg-muted">{when(d.at)}</span>
                  <span className="text-fg-subtle">{Math.max(1, Math.round(d.bytes / 1024))} KB</span>
                  <span className="flex-1" />
                  <Button size="sm" variant="ghost" disabled={!crash.enabled || busy === d.id} onClick={() => void dumpAction(d.id, true)}>
                    Send…
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy === d.id} onClick={() => void dumpAction(d.id, false)}>
                    Delete
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <span className="text-xs text-fg-subtle">None.</span>
          )}
        </Row>
      </Section>
    </>
  )
}
