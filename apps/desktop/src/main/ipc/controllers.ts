import { z } from 'zod'
import { handler as h, registerAll, type Handler } from '.'
import type { ControllerService } from '../controllers/service'

const kind = z.enum(['catalyst-center', 'apic', 'meraki'])
const region = z.enum(['global', 'canada', 'china', 'india', 'fedramp'])
const merakiId = z.string().regex(/^[\w-]{1,40}$/)
const meraki = z.strictObject({ region, orgId: merakiId, orgName: z.string().max(200), networkId: merakiId, networkName: z.string().max(200) })
const host = z.string().trim().min(1).max(300)
const port = z.number().int().min(1).max(65535)
const pin = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/)
const id = z.string().min(1).max(64)

export const ControllerProbeReq = z.strictObject({ host, port })
/** Meraki has no pin (public CA chain) and its host comes from the region: main ignores host and port for it. */
export const ControllerSaveReq = z
  .strictObject({ id: id.optional(), kind, name: z.string().trim().min(1).max(60), host, port, credentialId: id, pin: z.union([pin, z.literal('')]), meraki: meraki.optional() })
  .refine((r) => (r.kind === 'meraki' ? !!r.meraki : !!r.pin && !r.meraki), 'a Meraki entry needs its organization and network; other controllers need a trusted certificate')
export const MerakiOrgsReq = z.strictObject({ region, credentialId: id })
export const MerakiNetworksReq = z.strictObject({ region, credentialId: id, orgId: merakiId })

/** Saved controllers. Exported for the IPC contract test. Nothing here returns a secret. */
export function controllerHandlers(svc: Pick<ControllerService, 'list' | 'probe' | 'save' | 'remove' | 'merakiOrgs' | 'merakiNetworks'>): Record<string, Handler> {
  return {
    'controllers:list': h({ parse: (): undefined => undefined }, () => svc.list()),
    'controllers:probe': h(ControllerProbeReq, ({ host, port }) => svc.probe(host, port)),
    'controllers:save': h(ControllerSaveReq, (req) => svc.save(req)),
    'controllers:remove': h(id, (cid) => svc.remove(cid)),
    'controllers:merakiOrgs': h(MerakiOrgsReq, ({ region, credentialId }) => svc.merakiOrgs(region, credentialId)),
    'controllers:merakiNetworks': h(MerakiNetworksReq, ({ region, credentialId, orgId }) => svc.merakiNetworks(region, credentialId, orgId))
  }
}

export function registerControllerIpc(svc: ControllerService): void {
  registerAll(controllerHandlers(svc))
}
