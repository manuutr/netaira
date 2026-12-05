import { z } from 'zod'
import { handler as h, registerAll, type Handler } from '.'
import type { ControllerService } from '../controllers/service'

const kind = z.enum(['catalyst-center', 'apic'])
const host = z.string().trim().min(1).max(300)
const port = z.number().int().min(1).max(65535)
const pin = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)
const id = z.string().min(1).max(64)

export const ControllerProbeReq = z.strictObject({ host, port })
export const ControllerSaveReq = z.strictObject({ id: id.optional(), kind, name: z.string().trim().min(1).max(60), host, port, credentialId: id, pin })

/** Saved controllers. Exported for the IPC contract test. Nothing here returns a secret. */
export function controllerHandlers(svc: Pick<ControllerService, 'list' | 'probe' | 'save' | 'remove'>): Record<string, Handler> {
  return {
    'controllers:list': h({ parse: (): undefined => undefined }, () => svc.list()),
    'controllers:probe': h(ControllerProbeReq, ({ host, port }) => svc.probe(host, port)),
    'controllers:save': h(ControllerSaveReq, (req) => svc.save(req)),
    'controllers:remove': h(id, (cid) => svc.remove(cid))
  }
}

export function registerControllerIpc(svc: ControllerService): void {
  registerAll(controllerHandlers(svc))
}
