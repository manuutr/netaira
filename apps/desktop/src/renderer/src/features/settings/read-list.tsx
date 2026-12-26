import { useState } from 'react'
import { Button } from '../../design'
import { errorText } from '../../lib/errors'

/**
 * A list a settings row reads from main. A read that fails never looks like an empty list: what was
 * shown stays, and `problem` goes above it. `what` completes "Could not read the …".
 */
export function useReadList<T>(what: string, read: () => Promise<T[]>): { list: T[] | null; reload: () => Promise<void>; problem: React.ReactNode } {
  const [list, setList] = useState<T[] | null>(null)
  const [error, setError] = useState('')
  const reload = () =>
    read().then(
      (l) => {
        setList(l)
        setError('')
      },
      (e: unknown) => setError(errorText(e))
    )
  const problem = error && (
    <div role="alert" className="flex items-center justify-between gap-3 text-sm text-danger">
      <span>
        Could not read the {what}: {error}
      </span>
      <Button size="sm" variant="secondary" onClick={() => void reload()}>
        Try again
      </Button>
    </div>
  )
  return { list, reload, problem }
}
