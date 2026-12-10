import { Info } from 'lucide-react'
import { useState } from 'react'
import { Tooltip } from '../../design'
import { glassEscape } from '../../design/glass-escape'
import { GlassPopover, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '../../components/liquid-glass/glass-popover'
import type { Tab } from '../../store'
import { SessionRows } from '../liveness/StatusVitals'

/**
 * The pane strip's session details: an info button that unfolds into the session's rows (Liquid
 * Glass: Unfold). The button is hidden while they are out; Escape or a press outside folds them
 * back and focus returns to the button.
 */
export function ConnectionDetails({ tab, name }: { tab: Tab; name: string }) {
  const [open, setOpen] = useState(false)
  const escape = glassEscape(() => setOpen(false))
  // The tooltip steps aside while the popover is out: an open tooltip would take its Escape.
  return (
    <GlassPopover open={open} onOpenChange={setOpen}>
      <Tooltip label="Session details" side="bottom" disabled={open}>
        <GlassPopoverTrigger onKeyDown={escape} aria-label={'Session details for ' + name} className="size-5! px-0! text-fg-subtle! [&_svg]:size-3.5!">
          <Info aria-hidden />
        </GlassPopoverTrigger>
      </Tooltip>
      {/* Focus the popover, not its first copy button: that button's tooltip would take the first Esc. */}
      <GlassPopoverContent over="edge" side="bottom" align="end" initialFocus="content" onKeyDown={escape} aria-label={'Session details for ' + name} className="text-fg-muted">
        <GlassPopoverTitle className="truncate text-sm! text-fg">{name}</GlassPopoverTitle>
        <SessionRows tab={tab} />
      </GlassPopoverContent>
    </GlassPopover>
  )
}
