import { describe, expect, it } from 'vitest'
import { redact } from '@netaira/guard'
import { shownAnswer, visibleProse } from '../src/main/agent/answer-stream'

/**
 * The streamed workspace answer against the guard's own ground truth (packages/guard/test/
 * redact-corpus.test.ts): every simulator platform's configuration and the vendor snippets the
 * simulator does not render, quoted by a model inside a code fence and indented in prose. Every
 * prefix that ends near a secret is a snapshot some provider split could produce; none may show
 * the secret, or the start of it, when the finished answer does not.
 */

type SimDevice = { bgp: { password?: string }[] }
type SimShell = { start(): void; idle(): Promise<void>; input(s: string): void }
type SimModule = {
  makeDevice(p: string): SimDevice
  platforms(): string[]
  Shell: new (d: SimDevice, io: { write(s: string): void; close(): void }, rows: number) => SimShell
}
const SIM_PATH = '../../../packages/simulator/src/index.ts'
const { makeDevice, platforms, Shell } = (await import(/* @vite-ignore */ SIM_PATH)) as SimModule

const SEEDED: Record<string, string[]> = {
  ios: ['X.HsgL6x1il0RxkOSSvyQYwucySCt7qFm4v7pqCxkKM', 'e7Hj5Rm2pZkT0vYc8NwL3fXa9uIq6sDgOyBhKnM1', 'n3tw0rkRO', 'pr1vRW', '104D000A0618'],
  nxos: ['$5$Netaira$sim'],
  iosxr: ['e7Hj5Rm2pZkT0vYc8NwL3fXa9uIq6sDgOyBhKnM1'],
  junos: ['$6$REDACTED'],
  c9800: ['XfVbM_ZEXOMbOJfAVBMgfM'],
  aoscx: ['AQBapZ1vF4c7pQ1rUq8Hn2xK']
}
const BGP_SECRET = 'SimBgpS3cretQz'
const CONFIG_COMMANDS: Record<string, string[]> = {
  junos: ['show configuration | display set'],
  panos: ['show config running'],
  fortios: ['show'],
  vrp: ['display current-configuration'],
  aireos: ['show run-config commands'],
  routeros: ['/export']
}

async function configOf(p: string): Promise<string> {
  const d = makeDevice(p)
  for (const n of d.bgp) n.password = BGP_SECRET
  let out = ''
  const sh = new Shell(d, { write: (s) => (out += s), close: () => {} }, 100000)
  sh.start()
  await sh.idle()
  let all = ''
  for (const c of CONFIG_COMMANDS[p] ?? ['show running-config']) {
    out = ''
    sh.input(c + '\r')
    await sh.idle()
    await new Promise((r) => setTimeout(r, 5))
    all += out.replace(/\r/g, '') + '\n'
  }
  return all
}

/** Vendor lines the simulator does not render (from the guard's corpus test). */
const SNIPPETS: [string, string, string[]][] = [
  ['fortios', 'config system admin\n    edit "admin"\n        set password ENC SH2nlSm9QL9tapcHPXIqAXvX7vBJuuqu22hpa1JX0sBuKIo/3Xx4Q4vL5T9/M=\n    next\nend\nconfig vpn ipsec phase1-interface\n    edit "to-hq"\n        set psksecret ENC LMPzM2tmFkVAZyJ6oFR0aR+Iqg==\n    next\nend', ['SH2nlSm9QL9tapcHPXIqAXvX7vBJuuqu22hpa1JX0sBuKIo', 'LMPzM2tmFkVAZyJ6oFR0aR']],
  ['vrp', 'aaa\n local-user admin password irreversible-cipher $1c$O[4BTCx!+L$N[1YM;%0w<Ky)b7#pl5B!_SC>/~uz#{5~`^a!*;$\n local-user ops password cipher %^%#Hk2!x9;Q{z#%^%#\n#\nsnmp-agent community read cipher %^%#JvZ%Z!f1:7~eWR6p\\l4PLwbv,M_dlQ3$h*Z=fE|0%^%#\nike peer HQ\n pre-shared-key cipher %^%#PsK!v4lue%^%#', ['O[4BTCx', 'Hk2!x9', 'JvZ%Z!f1', 'PsK!v4lue']],
  ['panos', 'set mgt-config users admin phash $5$abcdefgh$ZYXWVUTSRQ\nset network ike gateway gw1 authentication pre-shared-key key -AQ==abcdEFGHijkl=', ['ZYXWVUTSRQ', 'abcdEFGHijkl']],
  ['aireos', 'config radius auth add 1 10.0.0.1 1812 ascii RadSecret\nconfig wlan security wpa akm psk set-key ascii Wl4nPassPhrase 2', ['RadSecret', 'Wl4nPassPhrase']],
  ['junos', '        encrypted-password "$6$Ab$Cd.Ef/Gh"; ## SECRET-DATA\nauthentication-key "$9$abc DEF 123"; ## SECRET-DATA', ['Cd.Ef/Gh', 'abc DEF 123']]
]

/** How a model quotes it: in a fence, and the same lines indented in a list. */
const answers = (config: string) => [
  'Here is what the device shows:\n\n```\n' + config.trim() + '\n```\n\nThat looks right.',
  'The relevant lines:\n\n' + config.trim().split('\n').map((l) => '    ' + l).join('\n') + '\n\nCheck them.'
]

/** No snapshot near a secret shows it, or its first characters, unless the finished answer does. */
function assertNoLeak(text: string, secrets: string[], label: string) {
  const final = shownAnswer(visibleProse(text, true))
  for (const s of secrets) {
    const head = s.slice(0, Math.min(s.length, 6))
    expect(final, `${label}: finished answer shows ${s}`).not.toContain(s)
    const finalHasHead = final.includes(head)
    for (let at = text.indexOf(s); at >= 0; at = text.indexOf(s, at + 1)) {
      for (let i = at; i <= Math.min(text.length, at + s.length + 120); i++) {
        const shown = shownAnswer(visibleProse(text.slice(0, i)))
        expect(shown, `${label}: prefix ${i} shows ${s}`).not.toContain(s)
        if (!finalHasHead) expect(shown, `${label}: prefix ${i} shows the start of ${s}`).not.toContain(head)
      }
    }
  }
}

describe('workspace answer stream: the guard corpus', () => {
  it.each(platforms())('%s configuration, quoted', async (p) => {
    const raw = await configOf(p)
    const truth = [...(SEEDED[p] ?? []), BGP_SECRET].filter((s) => raw.includes(s))
    // The finished text redacts these (the guard's own corpus checks it); the stream must too.
    for (const s of truth) expect(redact(raw).text).not.toContain(s)
    for (const [n, text] of answers(raw).entries()) assertNoLeak(text, truth, `${p}#${n}`)
  })

  it.each(SNIPPETS)('%s snippet, quoted', (name, config, secrets) => {
    for (const [n, text] of answers(config).entries()) assertNoLeak(text, secrets, `${name}#${n}`)
  })
})
