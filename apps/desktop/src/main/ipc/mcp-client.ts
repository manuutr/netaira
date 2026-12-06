import { z } from 'zod'
import { handler as h, registerAll, type Handler } from '.'
import type { OutsideToolsService } from '../mcp-client/service'

const none = { parse: (): undefined => undefined }
const id = z.string().min(1).max(64)

export const OutsideSaveReq = z.strictObject({
  id: id.optional(),
  name: z.string().trim().min(1).max(40),
  transport: z.enum(['http', 'stdio']),
  url: z.string().trim().max(500).optional(),
  token: z.string().max(4096).optional(),
  command: z.string().trim().max(500).optional(),
  args: z.array(z.string().max(1000)).max(50).optional(),
  env: z.array(z.strictObject({ key: z.string().trim().min(1).max(64), value: z.string().max(4096).optional() })).max(30).optional()
})
export const OutsideServerReq = z.strictObject({ id, enabled: z.boolean().optional(), ask: z.boolean().optional() })
export const OutsideToolReq = z.strictObject({ id, tool: z.string().min(1).max(128), on: z.boolean() })

/**
 * Outside tools (Settings › Assistant). The renderer names a server by id; the command, URL and
 * secrets come only from what the engineer saved here. Tokens and env values go in and never come
 * back. Exported for the IPC contract test.
 */
export function mcpClientHandlers(svc: Pick<OutsideToolsService, 'list' | 'save' | 'remove' | 'setServer' | 'connect' | 'setTool'>): Record<string, Handler> {
  return {
    'mcpClient:list': h(none, () => svc.list()),
    'mcpClient:save': h(OutsideSaveReq, (req) => svc.save(req)),
    'mcpClient:remove': h(id, (sid) => svc.remove(sid)),
    'mcpClient:setServer': h(OutsideServerReq, ({ id: sid, ...patch }) => svc.setServer(sid, patch)),
    'mcpClient:connect': h(id, (sid) => svc.connect(sid)),
    'mcpClient:setTool': h(OutsideToolReq, ({ id: sid, tool, on }) => svc.setTool(sid, tool, on))
  }
}

export function registerMcpClientIpc(svc: OutsideToolsService): void {
  registerAll(mcpClientHandlers(svc))
}
