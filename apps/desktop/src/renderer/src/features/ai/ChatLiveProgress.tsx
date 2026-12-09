import { useEffect, useRef, useState } from 'react'
import { providerName } from '@shared/providers'
import type { ChatProgress } from '@shared/workspace-chat'
import { useUi } from '../../store'
import { AiField } from '../../design'
import { LiveStatus } from './LiveStatus'
import { ThinkingBlock } from './RunProgress'
import { silenceText, watchSilence } from './status'

const WRITING = 'Writing the answer'

/**
 * The live part of a one-shot chat (workspace and capture conversations), the same as the
 * assistant panel's: the model's reasoning as it streams in a Thinking block, then the phase and
 * its timer ("Thinking · 7s", "Writing the answer · 2s"), and "No response from … for 45s" when
 * the provider goes quiet. Mount it for one request (it starts fresh each time).
 */
export function ChatLiveProgress({
  subscribe,
  verb = 'Thinking',
  model = true,
  hint,
  testId,
  answering = false
}: {
  /** The surface's progress events (window.netaira.workspaceChat.onProgress, packets.onProgress). */
  subscribe: (cb: (e: ChatProgress) => void) => () => void
  /** The phase before the model says anything (a capture stage such as "Decoding frames"). */
  verb?: string
  /** A model request is open (silence counts only then). */
  model?: boolean
  hint?: string
  testId?: string
  /**
   * Words of the answer are on screen (the workspace chat streams them above this): the field and
   * the reasoning step aside for them, and the status line stays as the one run status.
   */
  answering?: boolean
}): React.JSX.Element {
  const provider = useUi((s) => s.settings?.aiProvider)
  const [run, setRun] = useState<{ thinking: string; phase: string | null; since: number }>(() => ({ thinking: '', phase: null, since: Date.now() }))
  const last = useRef(Date.now())
  const [quiet, setQuiet] = useState<number | null>(null)
  // The surface's own verb restarts the timer when it changes before the model says anything.
  const [verbSince, setVerbSince] = useState({ verb, at: Date.now() })
  if (verbSince.verb !== verb) setVerbSince({ verb, at: Date.now() })

  useEffect(
    () =>
      subscribe((e) => {
        last.current = Date.now()
        if (e.kind === 'thinking') setRun((r) => ({ thinking: (r.thinking + e.text).slice(-32_000), phase: r.phase ?? 'Thinking', since: r.phase ? r.since : Date.now() }))
        else if (e.kind === 'writing') setRun((r) => (r.phase === WRITING ? r : { ...r, phase: WRITING, since: Date.now() }))
      }),
    [subscribe]
  )
  useEffect(() => {
    if (!model) return void setQuiet(null)
    last.current = Date.now()
    return watchSilence(() => last.current, setQuiet)
  }, [model])

  const phase = run.phase ?? verb
  const since = run.phase ? run.since : verbSince.at
  const thinking = phase !== WRITING
  return (
    <div className="space-y-2" data-testid={testId}>
      {/* F19: the status line is the one run status; a Thinking block appears only with reasoning to show. */}
      {model && run.thinking && !answering && <ThinkingBlock text={run.thinking} live={thinking} />}
      <LiveStatus verb={quiet !== null && model ? silenceText(providerName(provider ?? ''), quiet) : phase} since={since} hint={hint} />
      {/* Where the reply will appear, under the status line (as in Aira's panel); gone when the reply lands. */}
      {model && quiet === null && !answering && <AiField testId="chat-answer-field" className="w-full" />}
    </div>
  )
}
