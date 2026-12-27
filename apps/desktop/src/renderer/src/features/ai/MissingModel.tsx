import { CircleAlert } from 'lucide-react'
import { isModelId } from '@shared/providers'
import { ollamaPullCommand } from '@shared/ollama'
import { Button } from '../../design'
import { copyText } from '../../lib/report'
import { toast } from '../../lib/notify'
import { useUi } from '../../store'
import { useModelMenu } from './ModelMenu'

/**
 * A model the Ollama server does not have (UX audit F17): the cause in one line, then the two
 * fixes as actions. Kept out of AiPanel.tsx, which never touches the clipboard
 * (test/injection.test.ts): the command copied here is built only from the Ollama model in the
 * user's own settings, never from the error text or anything a device or server sent. When the
 * error names another model (the setting changed since), there is no copy action.
 */
export function MissingModel({ model }: { model: string }): React.JSX.Element {
  const configured = useUi((s) => (s.settings?.aiProvider === 'ollama' ? s.settings.ollamaModel : undefined))
  const command = configured && configured === model && isModelId(configured) ? ollamaPullCommand(configured) : null
  return (
    <div role="alert" data-testid="ai-missing-model" className="space-y-2 rounded-md border border-danger/30 px-2.5 py-2 text-xs animate-evidence-in">
      <p className="flex items-start gap-2 text-danger">
        <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
        <span>{model} isn't on your Ollama server.</span>
      </p>
      <div className="flex flex-wrap gap-1.5 pl-5.5">
        {command && (
          <Button size="sm" onClick={() => void copyText(command).then((ok) => ok && toast('Copied ' + command))}>
            Copy “{command}”
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => useModelMenu.getState().setOpen('composer')}>
          Choose another model
        </Button>
      </div>
    </div>
  )
}
