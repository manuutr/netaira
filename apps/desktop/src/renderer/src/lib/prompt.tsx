import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Button, Dialog, Input } from '../design'

interface PromptState {
  req: { title: string; value: string; secret?: boolean; description?: string; action?: string; resolve: (v: string | null) => void } | null
}
const usePrompt = create<PromptState>(() => ({ req: null }))

/**
 * The confirm button says what happens (a verb, never "OK"): `action` when given, else read off the
 * title ("New folder" creates, "Rename tab" renames, "Save layout as" saves).
 */
export function actionFor(title: string, action?: string): string {
  if (action) return action
  if (/^New\b/.test(title)) return 'Create'
  if (/^Rename\b/.test(title)) return 'Rename'
  if (/^Save\b/.test(title)) return 'Save'
  return 'Continue'
}

/** Electron has no window.prompt(); this is the in-app replacement. */
export function askText(title: string, value = '', opts: { secret?: boolean; description?: string; action?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => usePrompt.setState({ req: { title, value, ...opts, resolve } }))
}

export function PromptHost(): React.JSX.Element {
  const req = usePrompt((s) => s.req)
  // The last question stays on the dialog while it fades out: its title, words and value used to
  // empty the moment it closed.
  const last = useRef(req)
  if (req) last.current = req
  const shown = req ?? last.current
  const [v, setV] = useState('')
  const input = useRef<HTMLInputElement>(null)
  // Read the DOM value on submit: state can lag a frame behind fast input.
  const current = () => input.current?.value ?? v
  useEffect(() => void (req && setV(req.value)), [req])
  const done = (val: string | null) => {
    req?.resolve(val)
    usePrompt.setState({ req: null })
  }
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && done(null)}
      title={shown?.title ?? ''}
      description={shown?.description}
      footer={
        <>
          <Button variant="secondary" onClick={() => done(null)}>Cancel</Button>
          <Button variant="primary" onClick={() => done(current())}>{actionFor(shown?.title ?? '', shown?.action)}</Button>
        </>
      }
    >
      <form onSubmit={(e) => (e.preventDefault(), done(current()))}>
        <Input ref={input} autoFocus aria-label={shown?.title} type={shown?.secret ? 'password' : 'text'} value={v} onChange={(e) => setV(e.target.value)} />
      </form>
    </Dialog>
  )
}
