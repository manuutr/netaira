import { useEffect, useState } from 'react'
import { expandInterface } from '../../lib/engineer-text'
import type { Terminal } from '@xterm/xterm'
import { Button, cn, dataText, Dialog, EmptyState, Tooltip } from '../../design'
import { Popover, PopoverAnchor, PopoverContent } from '../../design/Popover'
import { copyText } from '../../lib/report'
import type { NetworkTarget } from '../../lib/highlight'
import { fmtWhen } from '../../lib/time'
import { useUi } from '../../store'
import { useDrafts } from '../ai/drafts'
import type { BlockController } from '../blocks/controller'
import { useBlocks } from '../blocks/store'
import { selectDeviceChat } from '../ai/workspace-chat'

/**
 * Mod+click on an interface (round 3): a small popover at the pointer, not a centred dialog. The
 * name, its full form when abbreviated, and what to do with it; Esc or a click away closes it.
 */
export function InterfacePopover({ target, term, insert, at, close, ask }: { target: NetworkTarget; term: Terminal; insert(command: string): void; at: { x: number; y: number }; close(): void; ask(text: string): void }) {
  const full = expandInterface(target.text)
  const name = full ?? target.text
  const command = 'show running-config interface ' + target.text
  const done = () => {
    close()
    term.focus()
  }
  return (
    <Popover open onOpenChange={(o) => { if (!o) done() }}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} />
      </PopoverAnchor>
      <PopoverContent side="bottom" align="start" aria-label={`Interface ${target.text}`} data-interface-popover className="w-auto max-w-80 space-y-2 p-2.5">
        <div className={cn(dataText, 'text-sm text-fg')}>{target.text}{full && <span className="text-fg-muted"> · {full}</span>}</div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" onClick={() => { void copyText(name); done() }}>{full ? 'Copy full name' : 'Copy'}</Button>
          <Button size="sm" variant="secondary" onClick={() => { insert(command); done() }}>Insert show run</Button>
          <Button size="sm" variant="ghost" onClick={() => { ask(target.text); close() }}>Ask Aira</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function TargetDialog({ target, insert, close, ask }: { target: NetworkTarget; insert(command: string): void; close(): void; ask(text: string): void }) {
  const command = target.kind === 'address' ? 'ping ' + target.text.split('/')[0] : 'show running-config interface ' + target.text
  // An abbreviated interface (Gi1/0/3) also offers its full name (GigabitEthernet1/0/3).
  const full = target.kind === 'interface' ? expandInterface(target.text) : null
  return <Dialog open title={target.text} description={full ?? undefined} onOpenChange={(open) => { if (!open) close() }}>
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => { insert(command); close() }}>Insert {command}</Button>
      <Button variant="secondary" onClick={() => { void copyText(target.text); close() }}>Copy</Button>
      {full && <Button variant="secondary" onClick={() => { void copyText(full); close() }}>Copy full name</Button>}
      <Button variant="secondary" onClick={() => { ask(target.text); close() }}>Ask Aira</Button>
    </div>
  </Dialog>
}

export function CommandHistory({ ctl, close }: { ctl: BlockController; close(): void }) {
  const [, refresh] = useState(0)
  useEffect(() => ctl.onChange(() => refresh((n) => n + 1)), [ctl])
  const blocks = ctl.blocks.filter((b) => !b.start.isDisposed && !b.end.isDisposed).slice().reverse()
  return <Dialog open title="Command blocks" description="Commands and their output from this connection." onOpenChange={(v) => { if (!v) close() }} className="w-[min(840px,92vw)]">
    {!blocks.length && <EmptyState title="No command history yet." hint="Commands you run in this terminal appear here. Jump between prompts" shortcut="blocks.prev" />}
    {blocks.map((b) => <HistoryBlock key={b.id} ctl={ctl} id={b.id} close={close} />)}
  </Dialog>
}

function HistoryBlock({ ctl, id, close }: { ctl: BlockController; id: number; close(): void }) {
  const [open, setOpen] = useState(false)
  const b = ctl.byId(id)
  if (!b) return null
  const output = open ? ctl.output(b) : ''
  const error = /^\s*%\s*(Invalid|Incomplete|Ambiguous|Error|Unknown)/im.test(output)
  const attach = () => {
    selectDeviceChat()
    useDrafts.getState().edit(ctl.tabId, { attachment: ctl.attachment(b) })
    useUi.getState().set({ aiOpen: true })
    close()
  }
  return <details className="border-b border-line py-2" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer rounded px-1 py-1 font-mono text-fg">
      {b.command} <Tooltip label={fmtWhen(b.closedAt, { seconds: true, cap: true })}><time className="ml-2 font-sans text-2xs tabular-nums text-fg-subtle">{fmtWhen(b.closedAt)}</time></Tooltip>
    </summary>
    {open && <div className={error ? 'border-l-2 border-danger pl-3' : 'pl-3'}>
      <pre className="selectable max-h-80 overflow-auto py-2 text-xs">{output}</pre>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" onClick={() => void ctl.copyOutput(b)}>Copy output</Button>
        <Button size="sm" onClick={() => { close(); void ctl.rerun(b) }}>Re-run</Button>
        <Button size="sm" onClick={attach}>Attach to Aira</Button>
        {error && <Button size="sm" onClick={() => { close(); ctl.ask(b) }}>Ask Aira why</Button>}
        <Button size="sm" variant="ghost" onClick={() => { ctl.term.scrollToLine(b.start.line); useBlocks.getState().select(ctl.tabId, id); close() }}>Show in terminal</Button>
      </div>
    </div>}
  </details>
}
