import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerStream, shownAnswer, visibleProse } from '../src/main/agent/answer-stream'

/**
 * The workspace chat's streamed answer (agent/answer-stream.ts) is shown before the reply is
 * complete. Every snapshot is a prefix of the reply, whatever the delta boundaries, so checking
 * every prefix covers every way a provider can split it.
 */

/** Secrets the guard redacts (packages/guard/test/redact.test.ts), each in a line of an answer. */
const SECRETS: [string, string[]][] = [
  ['Your config has enable secret 5 $1$mERr$hx5rVt7rPNoS4wqbXKX7m0 which is fine.', ['hx5rVt7rPNoS4wqbXKX7m0']],
  ['username admin privilege 15 secret 9 $9$nhEmQVczB7dqsO$X.HsgL6x1il0RxkOSSvyQYwucySCt7qFm4v7pqCxkKM', ['X.HsgL6x1il0', 'RxkOSSvyQYwucySCt7qFm4v7pqCxkKM']],
  ['Set username bob password 7 0822455D0A16 on both.', ['0822455D0A16']],
  ['Try `neighbor 10.0.0.2 password 7 13061E010803` again.', ['13061E010803']],
  ['snmp-server community s3cr3tRO RO\nsnmp-server community pr1v RW 10', ['s3cr3tRO', 'pr1v ']],
  ['snmp-server user u1 grp v3 auth sha AuthPass123 priv aes 128 PrivPass456', ['AuthPass123', 'PrivPass456']],
  ['The block reads:\ntacacs server T1\n address ipv4 10.1.1.1\n key 7 104D000A0618\nand it matches.', ['104D000A0618']],
  ['Use tacacs-server key MyTacKey there.', ['MyTacKey']],
  ['crypto isakmp key VpnKey!23 address 203.0.113.1', ['VpnKey!23']],
  ['Here it is:\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabcSECRETbody\n-----END RSA PRIVATE KEY-----\nDone.', ['MIIEowIBAAKCAQEA', 'abcSECRETbody']],
  ['        encrypted-password "$6$Ab$Cd.Ef/Gh"; ## SECRET-DATA', ['Cd.Ef/Gh']],
  ['set snmp community p4ssC0mm authorization read-only', ['p4ssC0mm']],
  ['Armored:\n-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQOYBGpgpBODYsecret\n-----END PGP PRIVATE KEY BLOCK-----\n', ['lQOYBGpgpBODYsecret']],
  ['PuTTY-User-Key-File-2: ssh-rsa\nEncryption: none\nPrivate-Lines: 1\nAAAAgppkBodySecret\nPrivate-MAC: 0123abcdmac\n', ['AAAAgppkBodySecret', '0123abcdmac']],
  ['Huawei shows local-user admin password irreversible-cipher %^%#ab cd ef9Secret%^%# here.', ['ef9Secret', 'ab cd']],
  ['PAN-OS: <entry name="admin"><phash>$1$xyzPhashSecret</phash></entry>', ['xyzPhashSecret']],
  ['LDAP: <bind-password>bind pass phrase here</bind-password> then <community>my comm str</community>', ['bind pass', 'pass phrase', 'my comm']],
  ['FortiOS: set password ENC SGVsbG9Gb3J0aVNlY3JldA== then end', ['SGVsbG9Gb3J0aVNlY3JldA']]
]

/** What any provider split could put on screen: the snapshot of every prefix. */
const everySnapshot = (text: string) => Array.from({ length: text.length + 1 }, (_, i) => shownAnswer(visibleProse(text.slice(0, i))))

describe('workspace answer stream: masking', () => {
  it.each(SECRETS)('no snapshot of %j shows its secret', (text, secrets) => {
    for (const shown of everySnapshot(text)) for (const s of secrets) expect(shown).not.toContain(s)
    // The complete text is redacted the same way.
    for (const s of secrets) expect(shownAnswer(visibleProse(text, true))).not.toContain(s)
  })

  it('neutralises a frame tag that arrives in pieces', () => {
    const text = 'See <device_output id="x"> and then </device_output> plus zero​width.'
    for (const shown of everySnapshot(text)) {
      expect(shown).not.toMatch(/<\/?device_output/)
      expect(shown).not.toContain('​')
    }
  })

  it('holds back the word being written', () => {
    expect(visibleProse('Check the uplink')).toBe('Check the ')
    expect(visibleProse('Check the uplink ')).toBe('Check the uplink ')
    expect(visibleProse('Check the uplink', true)).toBe('Check the uplink')
  })
})

describe('workspace answer stream: devices footer', () => {
  const reply = 'Start at the core.\n\n```devices\n[{"device":"D1","reason":"r","question":"q"}]\n```'

  it('never shows the footer, however it is split', () => {
    for (const shown of everySnapshot(reply)) {
      expect(shown).not.toContain('`')
      expect(shown).not.toContain('D1')
      expect(shown).not.toContain('devices')
    }
    expect(shownAnswer(visibleProse(reply, true))).toBe('Start at the core.')
  })

  it('holds a fence back only until it is not the footer', () => {
    expect(visibleProse('Run this:\n``')).toBe('Run this:')
    expect(visibleProse('Run this:\n```dev')).toBe('Run this:')
    // An ordinary code block shows once it can't be the footer (its line is still being written).
    expect(visibleProse('Run this:\n```cisco\nshow ip route\n')).toBe('Run this:\n```cisco\nshow ip route\n')
    expect(visibleProse('A tick `` in prose ')).toBe('A tick `` in prose ')
  })
})

describe('workspace answer stream: sending', () => {
  afterEach(() => vi.useRealTimers())

  it('sends whole snapshots at most every 40ms, only when they change, and nothing once stopped', () => {
    vi.useFakeTimers()
    const sent: string[] = []
    const stop = new AbortController()
    const stream = answerStream((t) => sent.push(t), stop.signal)
    stream.write('The uplink ')
    expect(sent).toEqual(['The uplink'])
    stream.write('is ')
    stream.write('down ')
    expect(sent).toHaveLength(1)
    vi.advanceTimersByTime(40)
    expect(sent).toEqual(['The uplink', 'The uplink is down'])
    // Only the held-back word changed: nothing new to show.
    vi.advanceTimersByTime(100)
    stream.write('becau')
    vi.advanceTimersByTime(100)
    expect(sent).toHaveLength(2)
    stream.write('se ')
    vi.advanceTimersByTime(100)
    expect(sent.at(-1)).toBe('The uplink is down because')
    stop.abort()
    stream.write('of a ')
    vi.advanceTimersByTime(100)
    stream.write('fault ')
    vi.advanceTimersByTime(100)
    expect(sent.at(-1)).toBe('The uplink is down because')
  })

  it('close drops a pending paint', () => {
    vi.useFakeTimers()
    const sent: string[] = []
    const stream = answerStream((t) => sent.push(t), new AbortController().signal)
    stream.write('One ')
    stream.write('two ')
    stream.close()
    vi.advanceTimersByTime(100)
    expect(sent).toEqual(['One'])
  })
})
