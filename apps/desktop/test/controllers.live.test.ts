import { describe, expect, it } from 'vitest'
import type { ControllerInfo } from '@shared/controllers'
import { pinnedRequest, probeCert } from '../src/main/controllers/pinned-https'
import { apicLogin, type Send } from '../src/main/controllers/clients'
import { ControllerTools } from '../src/main/controllers/tools'
import { NetworkPrivacy } from '../src/main/llm/network-privacy'

/**
 * Live smoke against the Cisco DevNet always-on sandboxes. Off by default.
 * NETAIRA_LIVE_CONTROLLERS=1 CATALYST_USER=… CATALYST_PASSWORD=… APIC_USER=… APIC_PASSWORD=… npx vitest run apps/desktop/test/controllers.live.test.ts
 */
const live = process.env.NETAIRA_LIVE_CONTROLLERS === '1'
const ctx = { runId: 'live', signal: new AbortController().signal }

async function controller(kind: ControllerInfo['kind'], host: string): Promise<ControllerInfo> {
  const pin = (await probeCert({ host, port: 443, timeoutMs: 20_000 })).pin
  return { id: kind, kind, name: kind, host, port: 443, credentialId: kind, pin, pinnedAt: Date.now() }
}

function tools(c: ControllerInfo, user: string, password: string, privacy?: NetworkPrivacy) {
  const audit: string[] = []
  return {
    audit,
    t: new ControllerTools({ controllers: () => [c], credential: async () => ({ username: user, password }), audit: { append: (e) => void audit.push(`${e.decision} ${e.command} ${e.reason}`) }, emit: () => {}, privacy, timeoutMs: () => 30_000 })
  }
}

describe.skipIf(!live)('live: DevNet sandboxes', () => {
  it('Catalyst Center: device by IP and a path trace (deleted afterwards)', async () => {
    const c = await controller('catalyst-center', process.env.CATALYST_HOST ?? 'sandboxdnac.cisco.com')
    const { t, audit } = tools(c, process.env.CATALYST_USER!, process.env.CATALYST_PASSWORD!)
    const d = await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx)
    console.log(d.text)
    expect(d.isError).toBeFalsy()
    expect(d.text).toContain('platform:')
    const p = await t.call('catalyst_center', { query: 'path_trace', params: { source_ip: '10.10.20.175', dest_ip: '10.10.20.178' } }, ctx)
    console.log(p.text)
    expect(p.isError).toBeFalsy()
    expect(p.text).toMatch(/status: (COMPLETED|FAILED)/)
    const miss = await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.9.9.9' } }, ctx)
    console.log(miss.text)
    expect(miss.text).toContain('No managed device has management address 10.9.9.9')
    const cl = await t.call('catalyst_center', { query: 'client', params: { mac: '00:11:22:33:44:55' } }, ctx)
    console.log(cl.text)
    console.log(audit.join('\n'))
    expect(audit.some((a) => a.startsWith('executed API DELETE /dna/intent/api/v1/flow-analysis/'))).toBe(true)
  }, 180_000)

  it('APIC: endpoint by IP and MAC, faults by tenant and node, masked follow-up by alias', async () => {
    const c = await controller('apic', process.env.APIC_HOST ?? 'sandboxapicdc.cisco.com')
    const privacy = new NetworkPrivacy()
    const { t, audit } = tools(c, process.env.APIC_USER!, process.env.APIC_PASSWORD!, privacy)
    const e = await t.call('apic', { query: 'endpoint', params: { ip: process.env.APIC_EP_IP ?? '10.193.101.36' } }, ctx)
    console.log(e.text)
    expect(e.isError).toBeFalsy()
    const n = await t.call('apic', { query: 'faults', params: { node: 101 } }, ctx)
    console.log(n.text.slice(0, 1500))
    expect(n.isError).toBeFalsy()
    // The tool lists what the raw query counts (up to its cap).
    const send: Send = async (method, path, o = {}) => {
      const r = await pinnedRequest({ host: c.host, port: c.port, pin: c.pin, method, path, body: o.body, headers: { Accept: 'application/json', ...o.headers }, maxBytes: 4 << 20, timeoutMs: 30_000 })
      return { status: r.status, body: r.body }
    }
    const auth = await apicLogin(send, process.env.APIC_USER!, process.env.APIC_PASSWORD!)
    const filter = 'and(ne(faultInst.severity,"cleared"),or(wcard(faultInst.dn,"/node-101/"),wcard(faultInst.dn,"/node-101]")))'
    const raw = JSON.parse((await send('GET', `/api/class/faultInst.json?${new URLSearchParams({ 'query-target-filter': filter, 'page-size': '1' })}`, { headers: auth })).body) as { totalCount: string }
    const listed = n.text.split('\n').filter((l) => /^(critical|major|minor|warning|info)\b/.test(l)).length
    console.log(`raw totalCount ${raw.totalCount}, listed ${listed}`)
    expect(listed).toBe(Math.min(Number(raw.totalCount), 50))
    // A tenant the model only knows by its alias (from the node's faults) is asked by its real name.
    const alias = /tenant (label-\d+-[a-f0-9]{6})/.exec(n.text)?.[1]
    expect(alias).toBeTruthy()
    const f = await t.call('apic', { query: 'faults', params: { tenant: alias } }, ctx)
    console.log(f.text.slice(0, 1500))
    expect(f.isError).toBeFalsy()
    expect(f.text).toMatch(/active faults under tenant label-/)
    console.log(audit.join('\n'))
  }, 180_000)
})
