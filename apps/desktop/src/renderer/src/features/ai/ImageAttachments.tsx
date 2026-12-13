import { ImagePlus, TriangleAlert, X } from 'lucide-react'
import { useRef } from 'react'
import { IMAGE_LIMITS, IMAGE_MEDIA_TYPES, IMAGE_NOTICE } from '@shared/images'
import { Button, Tooltip } from '../../design'
import { useUi } from '../../store'
import { useLocks, useTrust } from '../trust/store'
import { attachButton } from './look'
import { useDrafts } from './drafts'
import { attachImages, isImageFile, visionBlock, type DraftImage } from './images'
import { imageWins } from './paste'

/**
 * The image controls both composers share (the device chat's and the workspace chat's): chips with
 * the masking notice, the status lines, "Attach image" and paste. `draftKey` is a tab id, or
 * WORKSPACE_DRAFT for the workspace chat (drafts.ts).
 */

const NONE: DraftImage[] = []

/** A draft's images, why one was not attached, and the refusal when the model can't read them. */
export function useDraftImages(draftKey: string): { images: DraftImage[]; imageNote?: string; blind: string | null } {
  const images = useDrafts((s) => s.byTab[draftKey]?.images ?? NONE)
  const imageNote = useDrafts((s) => s.byTab[draftKey]?.imageNote)
  const settings = useUi((s) => s.settings)
  const health = useTrust((s) => s.health)
  // The model can't read images, when the window can tell (account clients, an Ollama model without "vision").
  const blind = images.length ? visionBlock(settings, health) : null
  return { images, imageNote, blind }
}

/**
 * Image files pasted into a composer go to its draft. Prose with an image beside it (cells from a
 * spreadsheet, a word processor) stays text; an image whose only text is its own address or file
 * name (copied from a browser or a file manager) is the image.
 */
export function pasteImages(e: React.ClipboardEvent, draftKey: string): void {
  if (!imageWins(e.clipboardData.getData('text/plain'))) return
  const files = [...e.clipboardData.items].flatMap((it) => (it.kind === 'file' && isImageFile(it) ? [it.getAsFile()].filter((f): f is File => !!f) : []))
  if (!files.length) return
  e.preventDefault()
  void attachImages(draftKey, files)
}

export function ImageChips({ draftKey, focus }: { draftKey: string; focus?: () => void }): React.JSX.Element | null {
  const { images } = useDraftImages(draftKey)
  if (!images.length) return null
  const remove = (id: string) => {
    useDrafts.getState().edit(draftKey, { images: images.filter((i) => i.id !== id), imageNote: undefined })
    focus?.()
  }
  return (
    <div data-testid="image-chips" className="mb-1.5 animate-evidence-in">
      <ul className="flex flex-wrap gap-1.5" aria-label="Attached images">
        {images.map((img, i) => (
          <li key={img.id} data-testid="image-chip" className="hop-drop-in group relative size-14 overflow-hidden rounded-sm border border-line bg-raised">
            <img src={img.thumb} alt={`Attached image ${i + 1}, ${img.width}×${img.height}`} title={`${img.width}×${img.height}`} className="size-full object-cover" />
            <Button variant="secondary" size="icon-sm" aria-label={`Remove image ${i + 1}`} className="absolute right-0.5 top-0.5 size-5" onClick={() => remove(img.id)}><X /></Button>
          </li>
        ))}
      </ul>
      <p data-testid="image-notice" className="mt-1 flex items-start gap-1 px-0.5 text-xs text-warn">
        <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />{IMAGE_NOTICE}
      </p>
    </div>
  )
}

/** Under the field: the model can't read the images, or why one was not attached. */
export function ImageStatus({ draftKey }: { draftKey: string }): React.JSX.Element {
  const { blind, imageNote } = useDraftImages(draftKey)
  return (
    <>
      {blind && <p role="status" data-testid="image-blind" className="mt-1 px-1.5 text-xs text-warn">{blind}</p>}
      {imageNote && <p role="status" data-testid="image-note" className="mt-1 px-1.5 text-xs text-fg-muted">{imageNote}</p>}
    </>
  )
}

/** "Attach image": hidden when the team policy turns images off. Lives in an `@container/attach` row. */
export function AttachImageButton({ draftKey, focus }: { draftKey: string; focus?: () => void }): React.JSX.Element | null {
  const locks = useLocks()
  const { images } = useDraftImages(draftKey)
  const file = useRef<HTMLInputElement>(null)
  if (locks.assistantImagesDisabled) return null
  return (
    <>
      <Tooltip label="Attach image" side="top">
        <button type="button" disabled={images.length >= IMAGE_LIMITS.perMessage} className={attachButton} onClick={() => file.current?.click()}>
          <ImagePlus aria-hidden className="size-4" /><span className="sr-only @min-[350px]/attach:not-sr-only">Attach image</span>
        </button>
      </Tooltip>
      <input ref={file} data-testid="image-file" type="file" multiple accept={IMAGE_MEDIA_TYPES.join(',')} className="hidden" onChange={(e) => {
        const files = [...(e.currentTarget.files ?? [])]
        e.currentTarget.value = ''
        void attachImages(draftKey, files).then(() => focus?.())
      }} />
    </>
  )
}
