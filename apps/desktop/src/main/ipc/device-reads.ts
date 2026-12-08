import { z } from 'zod'
import type { DeviceReads } from '../productivity/device-reads'
import { WATCH_MAX_SEC, WATCH_MIN_SEC, type WatchService } from '../productivity/watch'
import { handler as h, type Handler } from '.'
import type { Owns } from './productivity'

const tabId = z.string().min(1).max(64)
const Tab = z.strictObject({ tabId })
/** An IPv4 or MAC address as typed (main checks it strictly and builds every command itself). */
const Find = z.strictObject({ tabId, query: z.string().trim().min(1).max(64), follow: z.boolean() })
const Follow = z.strictObject({ tabId, follow: z.boolean() })
/** Which checks to take (ids, not commands): main maps them to the platform's commands. */
const Before = z.strictObject({ tabId, checks: z.array(z.enum(['interfaces', 'bgp', 'ospf', 'routes', 'ha', 'vpn', 'sdwan'])).min(1).max(7).optional() })

/**
 * Neighbours and change checks of the asking window's own tabs. The renderer names a tab, never a
 * command: main picks the read-only commands for the tab's platform and runs them through the guard.
 */
export function deviceReadHandlers(reads: DeviceReads, owns: Owns): Record<string, Handler> {
  const mine = (tabId: string, sender: object) => {
    if (!owns(tabId, sender)) throw new Error('This session is not open in this window')
    return tabId
  }
  return {
    'device:neighbors': h(Tab, ({ tabId }, e) => reads.neighbors(mine(tabId, e.sender))),
    'device:findHost': h(Find, ({ tabId, query, follow }, e) => reads.findHost(mine(tabId, e.sender), query, follow)),
    'device:followHost': h(Follow, ({ tabId, follow }, e) => reads.followHost(mine(tabId, e.sender), follow)),
    'device:checkPlan': h(Tab, ({ tabId }, e) => reads.plan(mine(tabId, e.sender))),
    'device:checkBefore': h(Before, ({ tabId, checks }, e) => reads.before(mine(tabId, e.sender), checks)),
    'device:checkAfter': h(Tab, ({ tabId }, e) => reads.after(mine(tabId, e.sender))),
    'device:cancel': h(Tab, ({ tabId }, e) => reads.cancel(mine(tabId, e.sender))),
    'device:checkForget': h(Tab, ({ tabId }, e) => reads.forget(mine(tabId, e.sender)))
  }
}

const WatchStartSchema = z.strictObject({ tabId, command: z.string().trim().min(1).max(512), intervalSec: z.number().int().min(WATCH_MIN_SEC).max(WATCH_MAX_SEC), inTab: z.boolean().optional(), untilChange: z.boolean().optional() })

/** Watches of the asking window's own tabs; main classifies the command and refuses anything but a read. */
export function watchHandlers(watch: WatchService, owns: Owns): Record<string, Handler> {
  return {
    'watch:start': h(WatchStartSchema, (req, e) => {
      if (!owns(req.tabId, e.sender)) throw new Error('This session is not open in this window')
      return watch.start(req, e.sender)
    }),
    'watch:stop': h(z.string().min(1).max(64), (id, e) => watch.stop(id, e.sender)),
    'watch:list': h({ parse: (): undefined => undefined }, (_, e) => watch.list(e.sender))
  }
}
