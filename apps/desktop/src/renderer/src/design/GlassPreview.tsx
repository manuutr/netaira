import { useState } from 'react'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Copy, Ellipsis, FileText, Plug, RotateCcw, Server, TerminalSquare, Unplug } from 'lucide-react'
import {
  GlassActionButton,
  GlassBadge,
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassCard,
  GlassSlideToConfirm,
  GlassTabs
} from '../components/liquid-glass'
import { Checkbox as GlassCheckbox } from '../components/liquid-glass/controls/Checkbox'
import { RangeSlider } from '../components/liquid-glass/controls/RangeSlider'
import { Switch as GlassSwitch } from '../components/liquid-glass/controls/Switch'
import { GlassAccordion, GlassAccordionClose, GlassAccordionContent, GlassAccordionItem, GlassAccordionList, GlassAccordionNext, GlassAccordionPrevious, GlassAccordionTrigger } from '../components/liquid-glass/glass-accordion'
import { GlassDateReel } from '../components/liquid-glass/glass-date-reel'
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle, GlassDialogTrigger } from '../components/liquid-glass/glass-dialog'
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator, GlassDropdownMenuTrigger } from '../components/liquid-glass/glass-dropdown-menu'
import { GlassInput, GlassInputError } from '../components/liquid-glass/glass-input'
import { GlassMenu, GlassMenuContent, GlassMenuItem, GlassMenuSeparator, GlassMenuTrigger } from '../components/liquid-glass/glass-menu'
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverTitle, GlassPopoverTrigger } from '../components/liquid-glass/glass-popover'
import { GlassSearch } from '../components/liquid-glass/glass-search'
import { GlassSelect } from '../components/liquid-glass/glass-select'
import { sweepFrom, sweepPage } from '../components/liquid-glass/glass-sweep'
// The toaster is the app's own (main.tsx); toasts go through lib/notify.
import { toast as glassToast } from '../lib/notify'

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Colour for clear glass to bend: flat shapes and text, which the kit's DOM snapshot can see. */
function Backdrop({ children, className = '' }: { children: React.ReactNode; className?: string }): React.JSX.Element {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-[#0b1d3a] p-6 ${className}`}>
      <div aria-hidden className="absolute -left-10 top-6 size-40 rounded-full bg-[#2f6bff]" />
      <div aria-hidden className="absolute right-6 -top-8 size-32 rounded-full bg-[#ff7a45]" />
      <div aria-hidden className="absolute bottom-0 left-1/3 h-16 w-64 rounded-full bg-[#21c08b]" />
      <div className="relative flex flex-wrap items-center gap-4">{children}</div>
    </div>
  )
}

/** Every Liquid Glass component in one place, for the spike and for review (#/design). */
export function GlassPreview(): React.JSX.Element {
  const [tab, setTab] = useState('live')
  const [on, setOn] = useState(true)
  const [tick, setTick] = useState(true)
  const [size, setSize] = useState(13)
  const [platform, setPlatform] = useState<string | null>('ios-xe')
  return (
    <div className="space-y-4" data-preview="liquid-glass">
      <Backdrop>
        <GlassButton>Connect</GlassButton>
        <GlassButton material="tinted" className="bg-accent text-accent-fg">Save</GlassButton>
        <GlassActionButton material="tinted" className="bg-neutral-900 text-white" pendingLabel="Backing up" successLabel="Backed up" resetAfter={2000} onAction={() => wait(1200)}>
          Back up now
        </GlassActionButton>
        <GlassTabs aria-label="View" value={tab} onValueChange={setTab} options={[{ value: 'live', label: 'Live' }, { value: 'saved', label: 'Saved' }, { value: 'diff', label: 'Diff' }]} />
        <GlassBadge>Preview</GlassBadge>
        <GlassButtonGroup aria-label="Terminal">
          <GlassButtonGroupItem aria-label="Copy"><Copy /></GlassButtonGroupItem>
          <GlassButtonGroupItem aria-label="Reconnect"><RotateCcw /></GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem aria-label="Disconnect"><Unplug /></GlassButtonGroupItem>
        </GlassButtonGroup>
      </Backdrop>
      <Backdrop>
        <div className="w-72"><GlassSlideToConfirm pendingLabel="Pushing" successLabel="Pushed" errorLabel="Not pushed, slide to retry" onConfirm={() => wait(1200)}>Slide to push to core-sw1</GlassSlideToConfirm></div>
        <GlassCard className="w-56 p-4 text-white">
          <p className="font-semibold">core-sw1</p>
          <p className="text-sm text-white/80">IOS-XE · 4 ms</p>
        </GlassCard>
        <div className="w-56"><RangeSlider label="Font size" value={size} onChange={setSize} min={10} max={20} /></div>
        <GlassSwitch label="Read-only" checked={on} onChange={setOn} />
        <GlassCheckbox label="Remember host key" checked={tick} onChange={setTick} />
      </Backdrop>
      <Backdrop>
        <GlassSelect label="Platform" value={platform} onValueChange={setPlatform} options={[{ value: 'ios-xe', label: 'Cisco IOS-XE' }, { value: 'nx-os', label: 'Cisco NX-OS' }, { value: 'junos', label: 'Junos' }]} />
        <GlassDropdownMenu over="center">
          <GlassDropdownMenuTrigger>New</GlassDropdownMenuTrigger>
          <GlassDropdownMenuContent>
            <GlassDropdownMenuItem onSelect={() => undefined}>SSH session</GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={() => undefined}>Serial session</GlassDropdownMenuItem>
            <GlassDropdownMenuSeparator />
            <GlassDropdownMenuItem onSelect={() => undefined}>Import…</GlassDropdownMenuItem>
          </GlassDropdownMenuContent>
        </GlassDropdownMenu>
        <GlassPopover>
          <GlassPopoverTrigger>Details</GlassPopoverTrigger>
          <GlassPopoverContent>
            <GlassPopoverTitle>core-sw1</GlassPopoverTitle>
            <GlassPopoverClose>Copy address</GlassPopoverClose>
          </GlassPopoverContent>
        </GlassPopover>
        <GlassMenu>
          <GlassMenuTrigger aria-label="More" className="w-12 px-0"><Ellipsis /></GlassMenuTrigger>
          <GlassMenuContent align="end">
            <GlassMenuItem onSelect={() => undefined}>Duplicate</GlassMenuItem>
            <GlassMenuSeparator />
            <GlassMenuItem destructive onSelect={() => undefined}>Delete</GlassMenuItem>
          </GlassMenuContent>
        </GlassMenu>
        <GlassDialog>
          <GlassDialogTrigger>Delete…</GlassDialogTrigger>
          <GlassDialogContent>
            <GlassDialogTitle>Delete core-sw1?</GlassDialogTitle>
            <GlassDialogDescription>Its saved scrollback goes with it.</GlassDialogDescription>
            <GlassDialogFooter>
              <GlassDialogClose>Cancel</GlassDialogClose>
              <GlassDialogClose variant="destructive">Delete</GlassDialogClose>
            </GlassDialogFooter>
          </GlassDialogContent>
        </GlassDialog>
        <GlassButton onClick={() => glassToast.success('Saved', { description: 'core-sw1' })}>Toast</GlassButton>
        <GlassButton onClick={(e) => { const change = () => undefined; if (!sweepPage({ ...sweepFrom(e.currentTarget), work: wait(400), change })) change() }}>Sweep</GlassButton>
      </Backdrop>
      <Backdrop className="min-h-80">
        <GlassSearch
          label="Find"
          placeholder="Find a session, snippet or command"
          className="w-96"
          onAction={() => undefined}
          layers={[
            { value: 'sessions', label: 'Sessions', icon: <Server />, items: [{ value: 'core-sw1', label: 'core-sw1' }, { value: 'edge-r1', label: 'edge-r1' }] },
            { value: 'snippets', label: 'Snippets', icon: <FileText />, items: [{ value: 'bgp', label: 'show ip bgp summary' }] },
            { value: 'commands', label: 'Commands', icon: <TerminalSquare />, items: [{ value: 'connect', label: 'Connect' }] }
          ]}
        />
        <Field name="host" className="w-72">
          <FieldLabel className="text-sm text-white">Host</FieldLabel>
          <GlassInput required placeholder="10.0.0.1" clearLabel="Clear host" start={<Plug />} />
          <GlassInputError match="valueMissing">Enter a host.</GlassInputError>
        </Field>
        <GlassDateReel aria-label="Window ends" mode="time" defaultValue="22:00" minuteStep={5} />
      </Backdrop>
      <Backdrop className="min-h-96">
        <GlassAccordion className="w-full">
          <GlassAccordionPrevious />
          <GlassAccordionNext />
          <GlassAccordionList>
            <GlassAccordionItem value="a"><GlassAccordionTrigger>Sessions</GlassAccordionTrigger><GlassAccordionContent>Saved devices and folders.</GlassAccordionContent></GlassAccordionItem>
            <GlassAccordionItem value="b"><GlassAccordionTrigger>Aira</GlassAccordionTrigger><GlassAccordionContent>Ask about what is on screen.</GlassAccordionContent></GlassAccordionItem>
          </GlassAccordionList>
          <GlassAccordionClose />
        </GlassAccordion>
      </Backdrop>
    </div>
  )
}
