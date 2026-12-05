import { z } from 'zod'
import type { McpService } from '../mcp/service'
import { handler as h, registerAll, type Handler } from '.'

const none = { parse: (): undefined => undefined }

/** Agent access (the local MCP server). The token never comes back: it goes to the clipboard from main. */
export function mcpHandlers(mcp: Pick<McpService, 'status' | 'newToken' | 'revoke'>): Record<string, Handler> {
  return {
    'mcp:status': h(none, () => mcp.status()),
    'mcp:newToken': h(z.strictObject({ client: z.enum(['claude', 'json']) }), ({ client }) => mcp.newToken(client)),
    'mcp:revoke': h(none, () => mcp.revoke())
  }
}

export function registerMcpIpc(mcp: McpService): void {
  registerAll(mcpHandlers(mcp))
}
