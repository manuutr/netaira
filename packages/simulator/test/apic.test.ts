import { describe, expect, it } from 'vitest'
import { Shell } from '../src/shell.ts'
import { makeApicDevice } from '../src/devices/apic.ts'
import { shellWords } from '../src/vendors/apic/index.ts'
import { ManualClock, setClock } from '../src/core/runtime.ts'

const LAB_TIME = Date.UTC(2026, 10, 24, 11, 2, 11, 418)

function session(rows = 40) {
  const d = makeApicDevice(LAB_TIME)
  setClock(d, new ManualClock(LAB_TIME))
  let out = ''
  const sh = new Shell(d, { write: (s) => (out += s), close: () => {} }, rows)
  sh.start()
  const take = (): string => {
    const o = out.replace(/\r\n/g, '\n')
    out = ''
    return o
  }
  const run = async (cmd: string): Promise<string> => {
    sh.input(cmd + '\r')
    await sh.idle()
    await new Promise((r) => setTimeout(r, 2))
    return take()
  }
  return { d, take, run }
}

describe('APIC personality (shell)', () => {
  it('prompt, banner and bash errors', async () => {
    const s = session()
    expect(s.take()).toMatch(/Application Policy Infrastructure Controller\napic1# $/)
    expect(await s.run('shwo version')).toContain('bash: shwo: command not found')
    expect(await s.run('show')).toContain('Error: Incomplete command')
    expect(await s.run('show fa')).toContain('Error: Ambiguous command')
    expect(await s.run('show nonsense')).toContain('Error: Invalid command')
  })

  it('does not page long output (bash writes straight to the terminal)', async () => {
    const s = session(10)
    s.take()
    const out = await s.run('moquery -c fabricNode')
    expect(out).not.toContain('--More--')
    expect(out).toContain('Total Objects shown: 6')
    expect(out).toMatch(/apic1# $/)
  })

  it('moquery: classes, DN, filters, json, errors', async () => {
    const s = session()
    s.take()
    expect(await s.run('moquery -c fvTenant')).toContain('Total Objects shown: 5')
    expect(await s.run("moquery -c fvTenant -f 'fv.Tenant.name==\"Acme\"'")).toMatch(/# fv\.Tenant\nname +: Acme\n/)
    expect(await s.run("moquery -c fvCEp -f 'fv.CEp.ip*\"10.1.10\"'")).toContain('Total Objects shown: 2')
    expect(await s.run('moquery -d uni/tn-Acme/ap-shop')).toMatch(/# fv\.Ap\n/)
    expect(await s.run('moquery -c fvTenant -f x')).toContain('Error: Invalid filter')
    expect(await s.run('moquery -c nothingHere')).toContain('No Mos found')
    expect(await s.run('moquery')).toContain('moquery: error: one of the arguments')
    const json = await s.run('moquery -c fvAp -o json')
    expect(JSON.parse(json.slice(json.indexOf('{'), json.lastIndexOf('}') + 1)).totalCount).toBe('2')
  })

  it('show endpoints filters by IP and MAC, and pipes filter like the shell', async () => {
    const s = session()
    s.take()
    expect(await s.run('show endpoints mac 00:50:56:a3:00:05')).toMatch(/Tenant {6}: Lab\n[\s\S]*00:50:56:A3:00:05 +10\.3\.0\.5/)
    expect(await s.run('show endpoints ip 10.9.9.9')).toContain('Total Dynamic Endpoints: 0')
    expect(await s.run('moquery -c fvCEp | grep -c dn')).toMatch(/^moquery[^\n]*\n8\n/)
    expect(await s.run('show version | grep leaf | wc -l')).toMatch(/\n2\n/)
    expect(await s.run('acidiag fnvread | tail -n 1')).toMatch(/\nTotal 3 nodes\n/)
    expect(await s.run('show version | sort')).toContain('bash: sort: command not found')
  })

  it('shell words: quotes group and are removed', () => {
    expect(shellWords(`moquery -c fvTenant -f 'fv.Tenant.name=="a b"' ""`)).toEqual(['moquery', '-c', 'fvTenant', '-f', 'fv.Tenant.name=="a b"', ''])
  })
})
