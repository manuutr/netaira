import { Info } from 'lucide-react'
import { Tooltip } from '../../design'
import { GlassPopover, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '../../components/liquid-glass/glass-popover'
import type { Tab } from '../../store'
import { SessionRows } from '../liveness/StatusVitals'

/**
 * The pane strip's session details: an info button that unfolds into the session's rows (Liquid
 * Glass: Unfold). The button is hidden while they are out; Escape or a press outside folds them
 * back and focus returns to the button.
 */
export function ConnectionDetails({ tab, name }: { tab: Tab; name: string }) {
  return (
    <GlassPopover>
      <Tooltip label="Session details" side="bottom">
        <GlassPopoverTrigger aria-label={'Session details for ' + name} className="size-5! px-0! text-fg-subtle! [&_svg]:size-3.5!">
          <Info aria-hidden />
        </GlassPopoverTrigger>
      </Tooltip>
      <GlassPopoverContent over="edge" side="bottom" align="end" aria-label={'Session details for ' + name} className="text-fg-muted">
        <GlassPopoverTitle className="truncate text-sm! text-fg">{name}</GlassPopoverTitle>
        <SessionRows tab={tab} />
      </GlassPopoverContent>
    </GlassPopover>
  )
}
