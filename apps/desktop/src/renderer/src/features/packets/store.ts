import { CAPTURE_DRAFT, useDrafts } from '../ai/drafts'
import { create } from 'zustand'
import type { CaptureSource, PacketView } from '@shared/packets'
import { errorText } from '../../lib/errors'
import { toast } from '../../lib/notify'

interface State {
  open: boolean
  acquire: boolean
  busy: boolean
  stage: string
  error: string
  view: PacketView | null
  chat: boolean
  /** The question being written: it is still there after a look at another chat. */
  draft: string
  /** `images`: small data: URL thumbnails of what the question carried. */
  chatTurns: { id: string; question: string; answer: string; images?: string[] }[]
  canFinish?: boolean
  selectedFrame?: number
  answer: string
}
export const usePackets = create<State>(() => ({ open: false, acquire: true, busy: false, stage: '', error: '', view: null, answer: '', chat: false, draft: '', chatTurns: [] }))
export const showPackets = () => usePackets.setState({ open: true })

export async function packetTask(stage: string, fn: () => Promise<void>) {
  if (usePackets.getState().busy) return
  usePackets.setState({ busy: true, stage, error: '' })
  try { await fn() }
  catch (e) { usePackets.setState({ error: errorText(e) }) }
  finally { usePackets.setState({ busy: false, stage: '', canFinish: false }) }
}

export function openTrace(source: CaptureSource) {
  showPackets()
  return loadTrace(() => window.netaira.packets.open(source), false)
}

export function attachCapture(file?: File) {
  if (usePackets.getState().busy) return
  const wasChat = usePackets.getState().chat
  usePackets.setState({ chat: true })
  return loadTrace(() => file ? window.netaira.packets.openDropped(file) : window.netaira.packets.open({ kind: 'file' }), true, wasChat).then(() => {
    // Another chat was chosen meanwhile: the error would stay behind in a chat with no tab.
    const { chat, error } = usePackets.getState()
    if (chat || !error) return
    usePackets.setState({ error: '' })
    toast.error('The capture was not opened', { description: error })
  })
}

function loadTrace(read: () => Promise<PacketView | null>, chat: boolean, wasChat = false) {
  return packetTask('Opening capture…', async () => {
    const view = await read()
    // Another chat chosen while the file opened stays: a change may be waiting there. The Capture tab leads back.
    if (view) usePackets.setState({ view, acquire: false, chat: chat && usePackets.getState().chat, draft: '', chatTurns: [], selectedFrame: view.rows[0]?.frame, answer: '' })
    else if (chat && !wasChat) usePackets.setState({ chat: false })
  })
}

export function detachCapture() {
  return packetTask('Removing attachment…', async () => {
    await window.netaira.packets.close()
    usePackets.setState({ chat: false, view: null, acquire: true, draft: '', chatTurns: [], answer: '', selectedFrame: undefined })
    useDrafts.getState().clear(CAPTURE_DRAFT)
  })
}

export function inspect(view: PacketView, filter: string, page = 0) {
  return packetTask('Filtering frames…', async () => {
    const next = await window.netaira.packets.view({ id: view.id, filter: filter.trim(), page })
    usePackets.setState({ view: next, selectedFrame: next.rows[0]?.frame, answer: '' })
  })
}
