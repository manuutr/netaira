import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatProgress } from '@shared/workspace-chat'
import { WorkspaceChat } from '../src/main/agent/workspace-chat'
import { setProviderEventLog } from '../src/main/llm/cloud-http'
import { GeminiProvider, geminiSchema, geminiThinking } from '../src/main/llm/gemini'
import { openaiReasons, OpenAIResponsesProvider } from '../src/main/llm/responses'
import type { LlmProvider, TurnRequest } from '../src/main/llm/types'
import { askPackets } from '../src/main/packets/assistant'
import { geminiStream, openaiStream } from './fake-cloud-sse'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

/** A turn that records every streamed callback in order. */
function recorder() {
  const seen: string[] = []
  const req: TurnRequest = {
    system: 'Answer.', messages: [{ role: 'user', parts: [{ type: 'text', text: 'Why is Gi1/1 down?' }] }], tools: [],
    signal: new AbortController().signal,
    onThinking: (d) => seen.push('think:' + d), onText: (d) => seen.push('text:' + d)
  }
  return { seen, req }
}
const body = (send: ReturnType<typeof vi.fn<typeof fetch>>, i = 0) => JSON.parse(String(send.mock.calls[i]![1]!.body))

afterEach(() => setProviderEventLog(null))

describe('OpenAI Responses API (streamed)', () => {
  it('streams reasoning summary deltas in order, before the answer, and logs event types only', async () => {
    const lines: string[] = []
    setProviderEventLog((l) => lines.push(l))
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(openaiStream({ summary: [['Checking ', 'carrier'], ['Then the peer']], text: ['Gi1/1 ', 'lost carrier.'], model: 'gpt-6-luna-2026' }))
    const { seen, req } = recorder()
    const r = await new OpenAIResponsesProvider('k', 'gpt-6-luna', send, 'high').turn(req)
    expect(seen).toEqual(['think:Checking ', 'think:carrier', 'think:\n\n', 'think:Then the peer', 'text:Gi1/1 ', 'text:lost carrier.'])
    expect(r).toMatchObject({ stop: 'end', model: 'gpt-6-luna-2026', message: { parts: [{ type: 'text', text: 'Gi1/1 lost carrier.' }] }, usage: { inputTokens: 13, outputTokens: 7 } })
    expect(body(send)).toMatchObject({ model: 'gpt-6-luna', stream: true, store: false, reasoning: { effort: 'high', summary: 'detailed' } })
    expect(lines).toContain('[provider-event] openai response.reasoning_summary_text.delta')
    expect(lines).toContain('[provider-event] openai response.output_text.delta')
    // Type only: never the streamed text.
    expect(lines.join('\n')).not.toMatch(/carrier|peer|Gi1/)
  })

  it('sends no reasoning to a model without it, and the answer still streams', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(openaiStream({ text: ['Up.'] }))
    const { seen, req } = recorder()
    await new OpenAIResponsesProvider('k', 'gpt-4.1-mini', send, 'low').turn(req)
    expect(openaiReasons('gpt-4.1-mini')).toBe(false)
    expect(body(send).reasoning).toBeUndefined()
    expect(seen).toEqual(['text:Up.'])
  })

  it('steps down the reasoning settings a model refuses, and keeps the one that works', async () => {
    const refuse = () => Response.json({ error: { message: 'Unsupported parameter: reasoning' } }, { status: 400 })
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(refuse())
      .mockResolvedValueOnce(refuse())
      .mockResolvedValueOnce(refuse())
      .mockResolvedValueOnce(openaiStream({ text: ['Up.'] }))
      .mockResolvedValueOnce(openaiStream({ text: ['Still up.'] }))
    const p = new OpenAIResponsesProvider('k', 'my-model', send, 'low')
    expect(await p.turn(recorder().req)).toMatchObject({ stop: 'end' })
    await p.turn(recorder().req)
    expect(send.mock.calls.map((_, i) => body(send, i).reasoning)).toEqual([
      { summary: 'detailed', effort: 'low' }, { summary: 'auto', effort: 'low' }, { summary: 'auto' }, undefined, undefined
    ])
  })

  it('a model without reasoning is asked once; a reasoning model tries each setting once', async () => {
    const refuse = () => Response.json({ error: { message: 'Unsupported parameter: reasoning.effort', param: 'reasoning.effort' } }, { status: 400 })
    const send = vi.fn<typeof fetch>().mockImplementation(async () => refuse())
    await expect(new OpenAIResponsesProvider('k', 'gpt-4.1', send, 'high').turn(recorder().req)).rejects.toThrow(/HTTP 400/)
    expect(send).toHaveBeenCalledTimes(1)
    // A reasoning model: the last rung (no reasoning) is refused too, and the error says how to go back.
    const strict = vi.fn<typeof fetch>().mockImplementation(async () => refuse())
    await expect(new OpenAIResponsesProvider('k', 'strict-model', strict, 'high').turn(recorder().req)).rejects.toThrow(/HTTP 400/)
    expect(strict).toHaveBeenCalledTimes(4)
  })

  it('falls back to Chat Completions where /v1/responses does not exist', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { message: 'Not found' } }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ id: 'my-model' }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Up.' }, finish_reason: 'stop' }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'Still up.' }, finish_reason: 'stop' }] }))
    const p = new OpenAIResponsesProvider('k', 'my-model', send)
    expect(await p.turn(recorder().req)).toMatchObject({ message: { parts: [{ text: 'Up.' }] } })
    expect(await p.turn(recorder().req)).toMatchObject({ message: { parts: [{ text: 'Still up.' }] } })
    expect(send.mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual(['/v1/responses', '/v1/models/my-model', '/v1/chat/completions', '/v1/chat/completions'])
  })

  it('withholds calls from a truncated reply and reports a stream failure with a fixed message', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(openaiStream({ calls: [{ id: 'c1', name: 'read_status' }], status: 'incomplete', reason: 'max_output_tokens' }))
      .mockResolvedValueOnce(new Response('event: response.failed\ndata: {"type":"response.failed","response":{"error":{"message":"secret device text"}}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
    const p = new OpenAIResponsesProvider('k', 'my-model', send)
    const truncated = await p.turn(recorder().req)
    expect(truncated.stop).toBe('max_tokens')
    expect(truncated.message.parts.some((x) => x.type === 'tool_call')).toBe(false)
    await expect(p.turn(recorder().req)).rejects.toThrow('The provider could not complete this request.')
  })
})

describe('Gemini native API (streamed)', () => {
  it('streams thought parts in order, before the answer, with the effort as a thinking level', async () => {
    const lines: string[] = []
    setProviderEventLog((l) => lines.push(l))
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(geminiStream({ thoughts: ['**Checking carrier**\n', 'The peer is down.'], text: ['Gi1/1 ', 'lost carrier.'], model: 'gemini-4-hydrogen-001' }))
    const { seen, req } = recorder()
    const r = await new GeminiProvider('k', 'gemini-4-hydrogen', send, 'high').turn(req)
    expect(seen).toEqual(['think:**Checking carrier**\n', 'think:The peer is down.', 'text:Gi1/1 ', 'text:lost carrier.'])
    expect(r).toMatchObject({ stop: 'end', model: 'gemini-4-hydrogen-001', usage: { inputTokens: 13, outputTokens: 7 }, message: { parts: [{ type: 'text', text: 'Gi1/1 lost carrier.' }] } })
    expect(body(send).generationConfig.thinkingConfig).toEqual({ includeThoughts: true, thinkingLevel: 'HIGH' })
    expect(send.mock.calls[0]![1]!.headers).toMatchObject({ 'x-goog-api-key': 'k' })
    expect(lines).toContain('[provider-event] gemini thought')
    expect(lines).toContain('[provider-event] gemini text')
    expect(lines.join('\n')).not.toMatch(/carrier|peer/)
  })

  it('gives Gemini 2.x a thinking budget, and retries without thinking when a model refuses it', async () => {
    expect(geminiThinking('gemini-2.5-flash-lite', 'medium')).toEqual({ includeThoughts: true, thinkingBudget: 8192 })
    expect(geminiThinking('gemini-3.8-flash')).toEqual({ includeThoughts: true })
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'thinking_config is not supported by this model' } }, { status: 400 }))
      .mockResolvedValueOnce(geminiStream({ text: ['Up.'] }))
    const { seen, req } = recorder()
    await new GeminiProvider('k', 'gemini-3.5-flash-lite', send).turn(req)
    expect(body(send, 0).generationConfig.thinkingConfig).toBeDefined()
    expect(body(send, 1).generationConfig.thinkingConfig).toBeUndefined()
    expect(seen).toEqual(['text:Up.'])
    // A refused level keeps the thoughts: the next try drops only the level.
    const levels = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'thinking_config is not supported by this model' } }, { status: 400 }))
      .mockResolvedValueOnce(geminiStream({ thoughts: ['Hmm.'], text: ['Up.'] }))
    const r2 = recorder()
    await new GeminiProvider('k', 'gemini-3.8-flash', levels, 'low').turn(r2.req)
    expect(body(levels, 0).generationConfig.thinkingConfig).toEqual({ includeThoughts: true, thinkingLevel: 'LOW' })
    expect(body(levels, 1).generationConfig.thinkingConfig).toEqual({ includeThoughts: true })
    expect(r2.seen).toEqual(['think:Hmm.', 'text:Up.'])
  })

  it('keeps tool schemas in the subset Gemini takes and lists only generateContent models', async () => {
    expect(geminiSchema({ type: 'object', additionalProperties: false, $schema: 'x', properties: { reason: { type: ['string', 'null'], description: 'Why' } }, required: ['reason'] }))
      .toEqual({ type: 'object', properties: { reason: { type: 'string', nullable: true, description: 'Why' } }, required: ['reason'] })
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ models: [
        { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] }
      ], nextPageToken: 'p2' }))
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/imagen-5', supportedGenerationMethods: ['predict'] }] }))
    expect(await new GeminiProvider('k', 'gemini-4-hydrogen', send).listModels()).toEqual([
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }, { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' }
    ])
    expect(String(send.mock.calls[1]![0])).toContain('pageToken=p2')
  })

  it('reports a safety stop as a refusal and withholds its calls', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(geminiStream({ calls: [{ name: 'read_status' }], finish: 'SAFETY' }))
    const r = await new GeminiProvider('k', 'gemini-4-hydrogen', send).turn(recorder().req)
    expect(r.stop).toBe('refusal')
    expect(r.message.parts).toEqual([])
  })
})

describe('workspace and capture chats', () => {
  // A provider that thinks, then answers, through whatever wrapper the chat puts around it.
  const thinker = (answer: string): LlmProvider => ({
    id: 'fake', capabilities: { tools: true, maxContext: 32_000, vision: false },
    turn: async (req) => {
      req.onActivity?.()
      req.onThinking('Looking at ')
      req.onThinking('the symptom.')
      req.onText(answer)
      return { message: { role: 'assistant', parts: [{ type: 'text', text: answer }] }, stop: 'end' }
    }
  })

  it('the workspace chat forwards reasoning, then the answer starting, then the answer so far, to its window', async () => {
    const events: ChatProgress[] = []
    const chat = new WorkspaceChat(() => ({ sessions: [], folders: [] }), async () => thinker('Check the DHCP lease first.'), (e) => events.push(e))
    const reply = await chat.ask('My laptop has no IP address.')
    expect(reply.text).toContain('DHCP lease')
    // The answer streams as whole snapshots, the word being written held back (answer-stream.ts).
    expect(events).toEqual([{ kind: 'activity' }, { kind: 'thinking', text: 'Looking at ' }, { kind: 'thinking', text: 'the symptom.' }, { kind: 'writing' }, { kind: 'answer', text: 'Check the DHCP lease' }])
  })

  it('the capture chat forwards the same progress', async () => {
    const events: ChatProgress[] = []
    const answer = await askPackets(thinker('Frame 4 shows a reset.'), [], 'What stands out?', undefined, 0, undefined, new AbortController().signal, [], (e) => events.push(e))
    expect(answer).toContain('Frame 4')
    expect(events.map((e) => e.kind)).toEqual(['activity', 'thinking', 'thinking', 'writing'])
  })
})
