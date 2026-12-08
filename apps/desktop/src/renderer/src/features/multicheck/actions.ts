import { ListChecks } from 'lucide-react'
import { registerActions } from '../../lib/actions'
import { selectedTabs } from '../multi/actions'
import { useMultiCheck } from './store'

let installed = false
export function installMultiCheckActions(): void {
  if (installed) return
  installed = true
  registerActions([
    {
      id: 'multicheck.open',
      title: 'Check these devices…',
      category: 'Automation',
      icon: ListChecks,
      keywords: 'before after snapshot change window compare check many devices',
      run: () => useMultiCheck.getState().show(selectedTabs().length ? { tabs: selectedTabs() } : undefined)
    }
  ])
}
