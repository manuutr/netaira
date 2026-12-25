import { useLocks } from '../trust/store'
import { isBuiltinPersona, isEdited } from '@shared/persona'
import { LayoutGrid, Plus } from 'lucide-react'
import { Badge, Button } from '../../design'
import { PersonaAvatar } from '../ai/PersonaDialog'
import { activatePersona, deletePersona, duplicatePersona, openPersonaGallery, resetPersona, usePersonaDialog, usePersonas } from '../ai/personas'
import { askConfirm } from '../../lib/confirm'
import { Row } from './parts'

/**
 * Settings › Assistant › Persona: every persona, the active one marked. Changes here save at once
 * like the log folder.
 */
export function PersonaRow(): React.JSX.Element {
  const { all, active } = usePersonas()
  const builtinOnly = !!useLocks().builtinPersonasOnly
  const dialog = usePersonaDialog.getState()
  return (
    <Row k="assistantPersonas" label="Persona" hint="The assistant's name, avatar and manner. Tone and focus only: read-only mode, approvals, the command guard and redaction always apply.">
      <ul aria-label="Personas" className="-mx-1">
        {all.map((p) => {
          const own = !isBuiltinPersona(p.id)
          const edited = isEdited(p)
          return (
            <li key={p.id} data-persona={p.id} className="group/p flex min-h-8 items-center gap-2 rounded-md px-1 hover:bg-hover">
              <PersonaAvatar avatar={p.avatar} size={22} />
              <span className="min-w-0 flex-1 truncate text-sm text-fg">{p.name}</span>
              {p.id === active.id && <Badge tone="accent">active</Badge>}
              {edited && <Badge>edited</Badge>}
              <span className="flex items-center gap-0.5">
                {p.id !== active.id && <Button size="sm" variant="ghost" onClick={() => void activatePersona(p.id)}>Use</Button>}
                {!builtinOnly && <>
                  <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => dialog.set({ mode: 'edit', persona: p })}>Edit</Button>
                  <Button size="sm" variant="ghost" aria-label={`Duplicate ${p.name}`} onClick={() => duplicatePersona(p)}>Duplicate</Button>
                </>}
                {own && (
                  <Button size="sm" variant="ghost" aria-label={`Delete ${p.name}`} onClick={async () => {
                    if (await askConfirm(`Delete ${p.name}?`, 'This persona is removed from this machine.', 'Delete')) void deletePersona(p.id)
                  }}>Delete</Button>
                )}
                {edited && <Button size="sm" variant="ghost" aria-label={`Reset ${p.name}`} onClick={async () => {
                  if (await askConfirm(`Reset ${p.name}?`, 'Your changes to this persona are deleted.', 'Reset', { keepFocus: true })) void resetPersona(p.id)
                }}>Reset</Button>}
              </span>
            </li>
          )
        })}
      </ul>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {builtinOnly
          ? <p data-testid="persona-policy" className="w-full text-xs text-fg-muted">Managed by your team policy: only the built-in personas, as shipped.</p>
          : <Button size="sm" data-testid="persona-new" onClick={() => dialog.set({ mode: 'new' })}><Plus /> New persona</Button>}
        <Button size="sm" data-testid="persona-browse" onClick={openPersonaGallery}><LayoutGrid /> Browse templates</Button>
      </div>
    </Row>
  )
}
