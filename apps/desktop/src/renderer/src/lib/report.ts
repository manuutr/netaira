import { writeClipboard } from './clipboard'
import { errorText } from './errors'
import { toast } from './notify'

/**
 * For a button whose work is one call: a failure is said, never dropped. `title` reads
 * "Could not lock the vault" (test/message-style.test.ts). Resolves to undefined when it failed.
 */
export const orSay = <T>(title: string, work: Promise<T>): Promise<T | undefined> =>
  work.catch((e: unknown) => {
    toast.error(title, { description: errorText(e) })
    return undefined
  })

/** Copy, and say so if it failed: the next paste would be something older. Resolves to whether it worked. */
export const copyText = (text: string): Promise<boolean> =>
  writeClipboard(text).then(
    () => true,
    (e: unknown) => {
      toast.error('Could not copy', { description: errorText(e) })
      return false
    }
  )
