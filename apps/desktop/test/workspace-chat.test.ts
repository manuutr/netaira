import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { IMAGE_LIMITS, IMAGES_POLICY_OFF, type AgentImage } from '@shared/images'
import type { ChatProgress } from '@shared/workspace-chat'
import type { Session } from '@shared/types'
import { WorkspaceChat } from '../src/main/agent/workspace-chat'
import { openDb } from '../src/main/db'
import { EgressLog } from '../src/main/egress/store'
import { WorkspaceQuestion, workspaceChatHandlers } from '../src/main/ipc/workspace-chat'
import { AiService } from '../src/main/llm/service'
import type { LlmProvider, TurnRequest, TurnResult } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'
import { DataKey } from '../src/main/vault/datakey'
import { fakeAnthropic } from './fake-llm'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: { handle: () => {} } }))

const session = (name: string, platform: Session['platform']): Session => ({
  id: 'saved-' + name, name, platform, host: name + '.example.test', port: 22, protocol: 'ssh', folderId: 'site', username: 'private-admin',
  notes: 'private-note', tags: ['private-site'], options: {}, credentialId: 'private-login', logToFile: false, color: null, favorite: false, lastConnectedAt: null
})
const deviceA = session('core-alpha', 'iosxe')
const deviceB = session('core-bravo', 'eos')
const firewall = session('border-charlie', 'fortios')
const folders = [{ id: 'site', parentId: null, name: 'Customer West', sort: 0 }]
const reply = (answer: string): TurnResult => ({ stop: 'end', message: { role: 'assistant', parts: [{ type: 'text', text: answer }] } })
const config = (turn: LlmProvider['turn'], sessions = [deviceA, deviceB, firewall]) => new WorkspaceChat(
  () => ({ sessions, folders }), async () => ({ id: 'test', capabilities: { tools: false, maxContext: 8000, vision: false }, turn })
)
const withDevices = (prose: string, choices: unknown[]) => prose + '\n```devices\n' + JSON.stringify(choices) + '\n```'
const recommendation = (device: string) => ({ device, reason: 'Check the tunnel endpoint for phase two failures.', question: 'Is the site tunnel established, and what read-only evidence explains the outage?' })

describe('workspace assistant', () => {
  it('shares candidate metadata only when the question calls for it', async () => {
    const requests: TurnRequest[] = []
    const chat = config(async req => { requests.push(req); return reply('OK') })
    for (const q of ['Hi', 'What is OSPF?', 'What is a VPN?', 'Which sessions are saved?']) await chat.ask(q)
    for (const req of requests.slice(0, 3)) expect(req.system).toContain('Current saved candidates: []')
    expect(requests[3]!.system).toContain('Total saved sessions: 3')
    expect(requests[3]!.system).toContain('"ref":"D3"')
  })

  it('answers without any sessions or tool support, remembers follow-ups, bounds history and resets', async () => {
    const requests: TurnRequest[] = []
    const chat = config(async req => { requests.push(req); return reply('Which clients see the timeouts?') }, [])
    for (let i = 0; i < 11; i++) expect((await chat.ask('Exchange number ' + i)).devices).toEqual([])
    expect(requests.at(-1)?.messages).toHaveLength(17)
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain('Exchange number 2')
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('Exchange number 0')
    expect(requests[1]?.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(requests[0]?.tools).toEqual([])
    expect(requests[0]?.meta).toEqual({ source: 'workspace' })
    chat.reset()
    await chat.ask('New conversation')
    expect(requests.at(-1)?.messages).toHaveLength(1)
  })

  it('limits recommendations to saved candidates, resolves aliases locally and protects the wire request', async () => {
    const chat = config(async req => {
      const wire = JSON.stringify([req.system, req.messages])
      for (const confidential of ['core-alpha', 'Customer West', 'private-site', 'private-admin', 'private-note', 'private-login', 'example.test']) {
        expect(wire.toLowerCase()).not.toContain(confidential.toLowerCase())
      }
      const alias = /(device-\d+-[a-f\d]{6})/.exec(req.system)![1]
      return reply(withDevices('Start with ' + alias + '.', [
        recommendation('invented-id'), { ...recommendation('D1'), command: 'extra field' }, recommendation('D1'), recommendation('D1'), recommendation('D2')
      ]))
    })
    const response = await chat.ask('Check core-alpha in Customer West for private-site')
    expect(response.text).toBe('Start with core-alpha.')
    expect(response.devices).toEqual([{ sessionId: deviceA.id, name: deviceA.name, reason: recommendation('D1').reason, question: recommendation('D1').question }])
  })

  it('keeps multiple matching saved sessions available and gives a handoff task for text-only replies', async () => {
    const chat = config(async () => reply('Which core device should we inspect?'))
    const ambiguous = await chat.ask('Log into core and check interfaces')
    expect(ambiguous.devices.map(d => d.sessionId)).toEqual([deviceA.id, deviceB.id])
    expect(ambiguous.devices.every(d => d.reason.includes('session name matches “core”'))).toBe(true)
    expect(ambiguous.devices.every(d => d.question.includes('interface state and counters') && d.question.includes('Log into core and check interfaces'))).toBe(true)
    const symptom = await chat.ask('The site VPN tunnel is down')
    expect(symptom.devices.map(d => d.sessionId)).toEqual([firewall.id])
    expect(symptom.devices[0]?.reason).toMatch(/Fortinet FortiOS.*firewall/)
    expect(symptom.devices[0]?.question).toContain('tunnel counters')
    const concept = await chat.ask('What is a VPN?')
    expect(concept.devices).toEqual([])
  })

  it('prefers the complete saved name and supports explicit requests naming both transports', async () => {
    const ssh = session('core-sw1', 'iosxe')
    const telnet = { ...session('core-sw1 (telnet)', 'iosxe'), host: ssh.host, protocol: 'telnet' as const }
    const chat = config(async () => reply('Check interface state.'), [ssh, telnet])
    expect((await chat.ask('Check core-sw1 (telnet)')).devices.map(d => d.name)).toEqual([telnet.name])
    expect((await chat.ask('Check core-sw1')).devices.map(d => d.name)).toEqual([ssh.name])
    expect((await chat.ask('Check core-sw1 and core-sw1 (telnet)')).devices.map(d => d.name).sort()).toEqual([ssh.name, telnet.name])
    expect((await chat.ask('Check Customer West')).devices.every(d => d.reason.includes('saved folder “Customer West”'))).toBe(true)
    expect((await chat.ask('Inspect private-site')).devices.every(d => d.reason.includes('saved tag “private-site”'))).toBe(true)
  })

  it('omits invalid choices, incomplete footers and targets removed during a request', async () => {
    const sessions = [deviceA, deviceB]
    const chat = config(async () => {
      sessions.shift()
      return reply(withDevices('Check the interface counters.', [recommendation('D1'), recommendation('made-up')]))
    }, sessions)
    expect((await chat.ask('Check core-alpha')).devices).toEqual([])
    const malformed = config(async () => reply('Look at the error counters.\n```devices\n!broken'))
    expect(await malformed.ask('What is an input error?')).toEqual({ text: 'Look at the error counters.', devices: [] })
  })

  it('isolates windows and cancels pending work on navigation even when an adapter finishes late', async () => {
    const requests: TurnRequest[] = []
    let finish!: (result: TurnResult) => void
    const channels = workspaceChatHandlers(() => config(async req => {
      requests.push(req)
      if (req.messages.some(m => m.parts.some(p => p.type === 'text' && p.text === 'Waiting'))) return new Promise(resolve => { finish = resolve })
      return reply('OK')
    }))
    const a = new EventEmitter(), b = new EventEmitter()
    const invoke = (win: EventEmitter, q: string) => {
      const h = channels['workspaceChat:ask']
      return h.fn(h.schema.parse({ question: q }) as never, { sender: win } as unknown as IpcMainInvokeEvent)
    }
    await invoke(a, 'First question')
    await invoke(b, 'Separate conversation')
    expect(requests[1]!.messages).toHaveLength(1)
    const pending = invoke(a, 'Waiting')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    expect(requests[2]!.messages).toHaveLength(3)
    await expect(invoke(a, 'Double send')).rejects.toThrow(/already in progress/)
    a.emit('did-navigate')
    expect(requests[2]!.signal.aborted).toBe(true)
    await invoke(a, 'Fresh chat')
    finish(reply('Stale reply'))
    await expect(pending).rejects.toThrow(/cancelled/)
    await invoke(a, 'Follow up on fresh chat')
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toMatch(/First question|Waiting|Stale reply/)
    await invoke(b, 'Follow up in second window')
    expect(requests.at(-1)?.messages).toHaveLength(3)
  })
})

/** A real PNG of random noise, `w`×`h` (main reads the size from its header). */
function png(w = 64, h = 48): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), randomBytes(w * 3)])))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

describe('workspace assistant and images', () => {
  const PNG = png()
  const img = (over: Partial<AgentImage> = {}): AgentImage => ({ mediaType: 'image/png', data: PNG.toString('base64'), ...over })
  const types = (req: TurnRequest) => req.messages.map(m => m.parts.map(p => p.type))
  const seeing = (turn: LlmProvider['turn'], vision: () => boolean, locked = () => false) => new WorkspaceChat(
    () => ({ sessions: [deviceA], folders }),
    async () => ({ id: 'anthropic', selection: { model: vision() ? 'claude-opus-5-5' : 'text-only-1' }, capabilities: { tools: false, maxContext: 200_000, vision: vision() }, turn }),
    undefined, undefined, () => ({ assistantImagesDisabled: locked() })
  )

  it('the workspaceChat:ask request takes up to four images, with the device chat limits', () => {
    expect(WorkspaceQuestion.parse({ question: 'what is this?', images: [img(), img(), img(), img()] }).images).toHaveLength(4)
    for (const bad of [
      { question: 'q', images: [img(), img(), img(), img(), img()] },
      { question: 'q', images: [] },
      { question: 'q', images: [img({ data: 'data:image/png;base64,' + img().data })] },
      { question: 'q', images: [img({ mediaType: 'image/bmp' as AgentImage['mediaType'] })] },
      { question: 'q', images: [{ ...img(), name: 'x.png' }] }
    ]) expect(WorkspaceQuestion.safeParse(bad).success).toBe(false)
  })

  it('images go before the text and stay in history; a model without vision is refused before anything is sent', async () => {
    const requests: TurnRequest[] = []
    let vision = true
    const chat = seeing(async req => { requests.push(req); return reply('A spine-leaf fabric.') }, () => vision)
    await chat.ask('What does this diagram show?', [img()])
    expect(types(requests[0]!)).toEqual([['image', 'text']])
    expect(requests[0]!.meta?.source).toBe('workspace')
    // The model was switched to one without vision: the earlier image is not dropped silently.
    vision = false
    await expect(chat.ask('And the uplinks?')).rejects.toThrow(/This conversation has images, and text-only-1 can't read them/)
    await expect(chat.ask('And this one?', [img()])).rejects.toThrow("text-only-1 can't read images. Pick a model that can, or remove the image.")
    expect(requests).toHaveLength(1)
    // Back on a model with vision: the refused questions left no trace in the conversation.
    vision = true
    await chat.ask('Which link is the uplink?')
    expect(types(requests[1]!)).toEqual([['image', 'text'], ['text'], ['text']])
    expect(JSON.stringify(requests[1]!.messages)).not.toMatch(/And the uplinks|And this one/)
    // A new conversation without images is fine on a model without vision.
    vision = false
    chat.reset()
    await chat.ask('What is OSPF?')
    expect(types(requests[2]!)).toEqual([['text']])
  })

  it(`keeps the last ${IMAGE_LIMITS.history} images of the conversation; older ones become a placeholder`, async () => {
    const requests: TurnRequest[] = []
    const chat = seeing(async req => { requests.push(req); return reply('Noted.') }, () => true)
    for (let i = 0; i < 3; i++) await chat.ask('Rack photo ' + i, [img(), img(), img(), img()])
    const sent = requests.at(-1)!.messages.flatMap(m => m.parts)
    expect(sent.filter(p => p.type === 'image')).toHaveLength(IMAGE_LIMITS.history)
    expect(sent.filter(p => p.type === 'text' && p.text === '[image removed from history: 64x48]')).toHaveLength(4)
  })

  it('the team policy lock and bad bytes are refused before the provider is asked', async () => {
    const turn = vi.fn(async () => reply('OK'))
    let locked = true
    const chat = seeing(turn, () => true, () => locked)
    await expect(chat.ask('look', [img()])).rejects.toThrow(IMAGES_POLICY_OFF)
    await chat.ask('Text alone is fine')
    locked = false
    await expect(chat.ask('look', [img({ mediaType: 'image/webp' })])).rejects.toThrow(/bytes are image\/png/)
    expect(turn).toHaveBeenCalledTimes(1)
  })

  it('the egress log stores a placeholder, never the image bytes', async () => {
    const api = await fakeAnthropic({ answer: 'A rack.' })
    const key = new DataKey()
    key.setKey(randomBytes(32))
    const log = new EgressLog(openDb(':memory:'), key)
    try {
      const settings = { get: () => ({ aiProvider: 'anthropic', aiModel: 'claude-opus-5-5', egressLog: true, aiConfigured: true }), apiKey: async () => 'sk-ant-api03-WORKSPACE-IMAGES' } as unknown as SettingsService
      const ai = new AiService(settings, { anthropicBaseURL: api.url, egress: log })
      const chat = new WorkspaceChat(() => ({ sessions: [], folders: [] }), () => ai.provider())
      await chat.ask('What is in this rack?', [img()])
      const sent = api.requests.find(r => r.path.startsWith('/v1/messages'))!.body as { messages: { content: { type: string }[] }[] }
      expect(sent.messages.at(-1)!.content.map(b => b.type)).toEqual(['image', 'text'])
      const row = log.list()[0]!
      expect(row.source).toBe('workspace')
      const payload = (await log.get(row.id))!.payload ?? ''
      expect(payload).not.toContain(img().data.slice(0, 200))
      expect(JSON.parse(payload).messages.at(-1).content[0].source.data).toEqual({ image: { mediaType: 'image/png', width: 64, height: 48, bytes: PNG.length, sha256: createHash('sha256').update(PNG).digest('hex') } })
    } finally {
      await api.close()
    }
  })
})

describe('workspace assistant: streamed answer', () => {
  const streaming = (parts: (alias: string) => string[], gate?: Promise<void>) => {
    const progress: ChatProgress[] = []
    const chat = new WorkspaceChat(
      () => ({ sessions: [deviceA, deviceB, firewall], folders }),
      async () => ({
        id: 'test', capabilities: { tools: false, maxContext: 8000, vision: false },
        turn: async (req) => {
          const alias = /(device-\d+-[a-f\d]{6})/.exec(req.system)?.[1] ?? ''
          const words = parts(alias)
          for (const [i, w] of words.entries()) {
            req.onText(w)
            await new Promise((r) => setTimeout(r, 50))
            if (gate && i === 2) await gate
            req.signal.throwIfAborted()
          }
          return reply(words.join(''))
        }
      }),
      (e) => progress.push(e)
    )
    return { chat, progress, answers: () => progress.flatMap((e) => (e.kind === 'answer' ? [e.text] : [])) }
  }

  it('streams names, never the alias, the secret or the devices footer; the reply replaces the last snapshot', async () => {
    const { chat, answers } = streaming((alias) => [
      'Start ', 'with ', alias.slice(0, 5), alias.slice(5), ' and ', 'check ', 'snmp-server ', 'community ', 's3cr', '3tRO ', 'RO ', 'first.',
      '\n``', '`devi', 'ces\n', JSON.stringify([recommendation('D1')]), '\n```'
    ])
    const response = await chat.ask('Check core-alpha in Customer West')
    const shown = answers()
    expect(shown.length).toBeGreaterThan(3)
    for (const text of shown) {
      expect(text).not.toMatch(/device-\d+/)
      expect(text).not.toContain('s3cr')
      expect(text).not.toContain('`')
      expect(text).not.toContain('D1')
      expect(response.text.startsWith(text)).toBe(true)
    }
    expect(shown.some((t) => t.includes('core-alpha'))).toBe(true)
    expect(response.text).toBe('Start with core-alpha and check snmp-server community <redacted> RO first.')
  })

  it('sends nothing once the question is stopped', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { chat, answers } = streaming(() => ['One ', 'two ', 'three ', 'four ', 'five '], gate)
    const asked = chat.ask('Explain this')
    await vi.waitFor(() => expect(answers().length).toBeGreaterThan(0))
    chat.cancel()
    const before = answers().length
    release()
    await expect(asked).rejects.toThrow(/cancelled/)
    await new Promise((r) => setTimeout(r, 120))
    expect(answers()).toHaveLength(before)
  })
})
