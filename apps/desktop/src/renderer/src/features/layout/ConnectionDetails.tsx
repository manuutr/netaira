import { Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger, StatusDot, Tooltip } from '../../design'
import type { Tab } from '../../store'
import { SessionRows } from '../liveness/StatusVitals'

/**
 * The connection details popover: from the status bar (the dot and name) or, with `info`, the
 * pane's connection strip (an info button; its own name, so the two never share one).
 */
/**
 * `compact`: the trigger is the state dot alone (the status bar, where the pane's strip already
 * names the session: one home per fact); its accessible name still says which session.
 */
export function ConnectionDetails({ tab, name, info, compact }: { tab: Tab; name: string; info?: boolean; compact?: boolean }) {
  const label = (info ? 'Session details for ' : 'Connection details for ') + name
  const trigger = info ? (
    <PopoverTrigger
      className="flex size-5 shrink-0 items-center justify-center rounded-md text-fg-subtle transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg active:bg-active data-[state=open]:bg-active data-[state=open]:text-fg"
      aria-label={label}
    >
      <Info aria-hidden className="size-3.5" />
    </PopoverTrigger>
  ) : (
    <PopoverTrigger
      className="-mx-1 inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-1.5 rounded-sm px-1 text-fg-muted transition-colors duration-[var(--dur-fast)] ease-[var(--ease-std)] hover:bg-hover hover:text-fg focus-visible:text-fg active:bg-active data-[state=open]:bg-active data-[state=open]:text-fg"
      aria-label={label}
    >
      <StatusDot state={tab.state} />{!compact && name}
    </PopoverTrigger>
  )
  return <Popover>
    {info ? <Tooltip label="Session details" side="bottom">{trigger}</Tooltip> : compact ? <Tooltip label={'Connection details · ' + name} side="top">{trigger}</Tooltip> : trigger}
    <PopoverContent side={info ? 'bottom' : 'top'} align={info ? 'end' : 'start'} sideOffset={8} aria-label={label}
      // Focus the popover, not its first copy button: its tooltip would take the first Esc.
      onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus() }}
      onCloseAutoFocus={(event) => {
        // A keyboard shortcut can open another dialog while this popover is unmounting.
        const active = document.activeElement
        if (active && active !== document.body && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(active)) {
          event.preventDefault()
        }
      }}
      className="w-72 text-fg-muted">
      <p className="mb-2 truncate text-sm font-medium text-fg">{name}</p><SessionRows tab={tab} />
    </PopoverContent>
  </Popover>
}
