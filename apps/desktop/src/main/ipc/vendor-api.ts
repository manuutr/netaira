import { z } from 'zod'
import { handler as h, registerAll, type Handler } from '.'
import type { FortiApiService } from '../vendor-api/service'
import type { PanosApiService } from '../vendor-api/panos-service'

const sessionId = z.string().min(1).max(64)
const port = z.number().int().min(1).max(65535)
const pin = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)

export const FortiApiSessionReq = z.strictObject({ sessionId })
export const FortiApiProbeReq = z.strictObject({ sessionId, port })
export const FortiApiSaveReq = z.strictObject({ sessionId, port, pin, token: z.string().max(512).optional() })

/** FortiOS API access for saved sessions. The renderer names a session; main reads its host. Exported for the IPC contract test. */
export function vendorApiHandlers(svc: Pick<FortiApiService, 'info' | 'probe' | 'save' | 'forget'>): Record<string, Handler> {
  return {
    'fortiApi:info': h(FortiApiSessionReq, ({ sessionId }) => svc.info(sessionId)),
    'fortiApi:probe': h(FortiApiProbeReq, ({ sessionId, port }) => svc.probe(sessionId, port)),
    'fortiApi:save': h(FortiApiSaveReq, (req) => svc.save(req)),
    'fortiApi:forget': h(FortiApiSessionReq, ({ sessionId }) => svc.forget(sessionId))
  }
}

/** PAN-OS XML API access: the same shapes as FortiOS, on its own channels and store. */
export function panosApiHandlers(svc: Pick<PanosApiService, 'info' | 'probe' | 'save' | 'forget'>): Record<string, Handler> {
  return {
    'panosApi:info': h(FortiApiSessionReq, ({ sessionId }) => svc.info(sessionId)),
    'panosApi:probe': h(FortiApiProbeReq, ({ sessionId, port }) => svc.probe(sessionId, port)),
    'panosApi:save': h(FortiApiSaveReq, (req) => svc.save(req)),
    'panosApi:forget': h(FortiApiSessionReq, ({ sessionId }) => svc.forget(sessionId))
  }
}

export function registerVendorApiIpc(svc: FortiApiService, panos?: PanosApiService): void {
  registerAll(vendorApiHandlers(svc))
  if (panos) registerAll(panosApiHandlers(panos))
}
