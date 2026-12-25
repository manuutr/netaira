import { useMemo, useState } from 'react'
import { Pencil, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Button, Dialog, EmptyState, Input, Tooltip } from '../../design'
import { fmtWhen } from '../../lib/time'
import { layoutSummary } from '../../lib/saved-layouts'
import { useUi } from '../../store'
import { openSavedLayout } from './open'
import { deleteLayout, renameLayout, saveLayoutAs, updateLayout, useLayouts } from './store'
import { byName } from '../../lib/natural'

/** Saved layouts: open, update with the current tabs, rename, delete; and save the current window. */
export function LayoutsDialog(): React.JSX.Element {
  const open = useLayouts((s) => s.dialogOpen)
  const items = useLayouts((s) => s.items)
  const lastId = useLayouts((s) => s.lastId)
  const hasTabs = useUi((s) => s.workspaces.length > 0)
  const [q, setQ] = useState('')
  const setOpen = (o: boolean) => {
    useLayouts.setState({ dialogOpen: o })
    if (!o) setQ('')
  }
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const sorted = [...items].sort(byName)
    return needle ? sorted.filter((l) => l.name.toLowerCase().includes(needle)) : sorted
  }, [items, q])

  const openOne = (id: string) => {
    const l = useLayouts.getState().items.find((x) => x.id === id)
    if (!l) return
    setOpen(false)
    void openSavedLayout(l)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Layouts"
      description="Saved tabs, their splits and the session in each pane. Opening one adds its tabs after the open ones; nothing open is closed."
      className="w-[min(620px,94vw)]"
      footer={
        <Button
          variant={items.length ? 'secondary' : 'primary'}
          disabled={!hasTabs}
          onClick={() => {
            setOpen(false)
            void saveLayoutAs()
          }}
        >
          Save current as…
        </Button>
      }
    >
      {items.length > 0 && (
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) {
                e.preventDefault()
                openOne(shown[0].id)
              }
            }}
            placeholder="Filter layouts"
            className="pl-8"
            aria-label="Filter layouts"
          />
        </div>
      )}
      {items.length === 0 ? (
        <EmptyState title="No layouts yet." hint="Open saved sessions in tabs and splits, then choose Save current as." />
      ) : shown.length === 0 ? (
        <EmptyState title={`No layout matches “${q.trim()}”.`} />
      ) : (
        <ul className="-mx-1 max-h-[50vh] overflow-y-auto" aria-label="Saved layouts">
          {shown.map((l) => (
            <li key={l.id} data-layout={l.name} className="group flex items-center gap-2 rounded-md px-1 hover:bg-hover">
              <button type="button" className="flex min-w-0 flex-1 flex-col items-start py-1.5 rounded-sm text-left" onClick={() => openOne(l.id)} aria-label={`Open layout ${l.name}`}>
                <span className="truncate text-sm text-fg">
                  {l.name}
                  {l.id === lastId && <span className="ml-2 text-2xs text-fg-subtle">last used</span>}
                </span>
                <span className="text-xs text-fg-subtle">
                  {layoutSummary(l)} · saved {fmtWhen(l.savedAt)}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <Tooltip label="Update with current tabs">
                  <Button size="icon-sm" variant="ghost" disabled={!hasTabs} aria-label={`Update ${l.name} with current tabs`} onClick={() => void updateLayout(l.id)}>
                    <RefreshCw />
                  </Button>
                </Tooltip>
                <Tooltip label="Rename">
                  <Button size="icon-sm" variant="ghost" aria-label={`Rename ${l.name}`} onClick={() => void renameLayout(l.id)}>
                    <Pencil />
                  </Button>
                </Tooltip>
                <Tooltip label="Delete">
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete ${l.name}`} onClick={() => void deleteLayout(l.id)}>
                    <Trash2 />
                  </Button>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
