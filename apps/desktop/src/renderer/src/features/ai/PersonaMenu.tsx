import { useState } from 'react'
import { useLocks } from '../trust/store'
import { Tooltip } from '../../design'
import { glassEscape } from '../../design/glass-escape'
import { GlassButtonGroup, GlassButtonGroupItem } from '../../components/liquid-glass'
import { GlassMenu, GlassMenuContent, GlassMenuGroup, GlassMenuItem, GlassMenuLabel, GlassMenuRadioGroup, GlassMenuRadioItem, GlassMenuSeparator, GlassMenuTrigger } from '../../components/liquid-glass/glass-menu'
import { openSettings } from '../../lib/settings-nav'
import { PersonaAvatar } from './PersonaDialog'
import { Aira, AIRA_STATE_TEXT, READ_ONLY_BADGE } from './Aira'
import type { AiraState } from './aira-state'
import { activatePersona, duplicatePersona, openPersonaGallery, usePersonaDialog, usePersonas } from './personas'

/**
 * The assistant panel's title: the active persona's avatar and name. Its glass grows into a menu
 * (Liquid Glass: Grow) to switch persona, edit the active one or make a new one. The panel's
 * accessible name stays "Assistant".
 */
export function PersonaMenu({ state = 'idle', readOnly = false }: { state?: AiraState; readOnly?: boolean }): React.JSX.Element {
  const { all, active } = usePersonas()
  const builtinOnly = !!useLocks().builtinPersonasOnly
  const dialog = usePersonaDialog.getState()
  // Radio items keep a glass menu open; picking a persona is the whole errand here, so it closes.
  const [open, setOpen] = useState(false)
  const escape = glassEscape(() => setOpen(false))
  // G10: read-only shows here as Aira's pose and a lock on her avatar, not a second switch.
  const tip = readOnly ? READ_ONLY_BADGE : `${active.name}: ${AIRA_STATE_TEXT[state].toLowerCase()}`
  return (
    <GlassMenu open={open} onOpenChange={setOpen}>
      <GlassButtonGroup aria-label="Persona" size="sm" className="min-w-0 max-w-[12rem] bg-raised text-fg">
        <Tooltip label={tip} disabled={open}>
          <GlassMenuTrigger asChild>
            <GlassButtonGroupItem
              onKeyDown={escape}
              data-testid="ai-persona"
              data-aira-header={state}
              aria-label={`Assistant persona: ${active.name}${readOnly ? '. Read-only: can read and explain, not change' : ''}`}
              className="min-w-0 gap-1.5 pl-0.5 pr-2.5 text-xs! @[22rem]:text-sm!"
            >
              {/* Aira, live (G2): 24 px in the glass, 22 in a narrow panel (the class wins over the inline size). The pill is the affordance: no chevron. */}
              <Aira state={state} avatar={active.avatar} lock={readOnly} size={24} className="size-[22px]! @[22rem]:size-6!" />
              <span data-persona-name="" className="min-w-0 truncate">{active.name}</span>
            </GlassButtonGroupItem>
          </GlassMenuTrigger>
        </Tooltip>
      </GlassButtonGroup>
      <GlassMenuContent align="start" className="min-w-56" onKeyDown={escape}>
        <GlassMenuGroup>
          <GlassMenuLabel>Persona</GlassMenuLabel>
          <GlassMenuRadioGroup value={active.id} onValueChange={(id: string) => { setOpen(false); void activatePersona(id) }}>
            {all.map((p) => (
              <GlassMenuRadioItem key={p.id} value={p.id}>
                <PersonaAvatar avatar={p.avatar} size={16} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
              </GlassMenuRadioItem>
            ))}
          </GlassMenuRadioGroup>
        </GlassMenuGroup>
        <GlassMenuSeparator />
        {/* The team policy's `personas: "builtin"`: switching only, no persona of your own. */}
        {!builtinOnly && <>
          <GlassMenuItem onSelect={() => dialog.set({ mode: 'edit', persona: active })}>
            <span className="min-w-0 flex-1 truncate">Edit {active.name}…</span>
          </GlassMenuItem>
          <GlassMenuItem onSelect={() => duplicatePersona(active)}>Duplicate…</GlassMenuItem>
          <GlassMenuItem onSelect={() => dialog.set({ mode: 'new' })}>New persona…</GlassMenuItem>
        </>}
        <GlassMenuItem onSelect={openPersonaGallery}>Browse templates…</GlassMenuItem>
        <GlassMenuSeparator />
        <GlassMenuItem onSelect={() => openSettings('assistantPersonas')}>Manage personas…</GlassMenuItem>
      </GlassMenuContent>
    </GlassMenu>
  )
}
