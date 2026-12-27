import { createServer, connect as dial, type Socket } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, showSessions, test, treeRow } from './fixtures'

const SHOTS = process.env['NETAIRA_SHOTS']
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

type Ghost = { text: string; latencies: number[]; work: number[]; live: Record<string, string[] | undefined> }
const ghost = (page: Page) => page.evaluate(() => (window as unknown as { __netairaTest: { ghost: () => Ghost } }).__netairaTest.ghost())
const ghostText = (page: Page) => async () => (await ghost(page)).text
/** Wait until the device has echoed what we typed (the screen is current). */
const echoed = async (termText: () => Promise<string>, re: RegExp) => expect.poll(termText).toMatch(re)

test('ghost text at the IOS-XE prompt: → and End accept, Tab always goes to the device, hints show help', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('sh')
  await expect.poll(ghostText(page)).toBe('ow')
  await page.keyboard.press('ArrowRight')
  await echoed(hop.termText, /core-sw1#show$/)
  await page.keyboard.type(' ip int')
  await expect.poll(ghostText(page)).toBe('erface')
  // The hint list names what the word can be, with its help.
  await expect(page.locator('.hop-hints')).toBeVisible()
  await expect(page.locator('.hop-hints')).toContainText('interface')
  await shot(page, 'autocomplete-ghost')
  await page.keyboard.press('End')
  await echoed(hop.termText, /core-sw1#show ip interface$/)
  // Ghost text is drawn over the canvas: never in the buffer (copy, logs, find).
  expect(await hop.termText()).not.toMatch(/show ip interfaceerface/)
  await page.keyboard.type(' br')
  await expect.poll(ghostText(page)).toBe('ief')
  // Tab never accepts, even with a ghost shown: one 0x09 to the device, whose own completion answers.
  const got: string[] = []
  const onInput = (d: string) => void got.push(d)
  hop.sims.ios.events.on('input', onInput)
  await page.keyboard.press('Tab')
  await expect.poll(() => got.join('')).toBe('\t')
  hop.sims.ios.events.off('input', onInput)
  await echoed(hop.termText, /core-sw1#show ip interface brief\s*$/)
  expect(await ghostText(page)()).toBe('')
  await page.keyboard.press('Enter')
  await echoed(hop.termText, /Vlan10[\s\S]*core-sw1#\s*$/)

  // The listing the user just ran taught the interfaces (passively): they complete now.
  await expect.poll(async () => (await ghost(page)).live['interfaces']?.length ?? 0).toBeGreaterThan(3)
  expect((await ghost(page)).live['interfaces']).toEqual(expect.arrayContaining(['Vlan10', 'Loopback0']))
  // Several learned values: no ghost, the hints list them.
  await page.keyboard.press('Control+U')
  await page.keyboard.type('show interfaces Vlan')
  await expect(page.locator('.hop-hints')).toContainText('Vlan20')
  await page.keyboard.press('Control+U')
  await page.keyboard.type('show interfaces Lo')
  await expect.poll(ghostText(page)).toBe('opback0')
  await page.keyboard.press('ArrowRight')
  await echoed(hop.termText, /core-sw1#show interfaces Loopback0$/)
  await page.keyboard.press('Control+U')
  await echoed(hop.termText, /core-sw1#\s*$/)

  // Nothing was sent that the user did not type or accept: every command line on screen is ours.
  const commands = (await hop.termText()).split('\n').filter((l) => /^core-sw1#\S/.test(l)).map((l) => l.replace(/^core-sw1#/, '').trim())
  expect(commands).toEqual(['show ip interface brief'])
})

test('no ghost where it must not be: config mode follows the prompt; off in Settings', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('conf t\r')
  await echoed(hop.termText, /core-sw1\(config\)#\s*$/)
  await page.keyboard.type('interf')
  await expect.poll(ghostText(page)).toBe('ace')
  await page.keyboard.press('Control+U')
  await page.keyboard.type('end\r')
  await echoed(hop.termText, /core-sw1#\s*$/)

  // Cursor moved back into the line: nothing is suggested, and → moves the cursor on the device.
  await page.keyboard.type('show ip int')
  await expect.poll(ghostText(page)).toBe('erface')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
  await expect.poll(ghostText(page)).toBe('')
  await page.keyboard.press('Control+E')
  await page.keyboard.press('Control+U')
  await echoed(hop.termText, /core-sw1#\s*$/)

  // A ghost left on screen is not accepted once the view is scrolled back: → goes to the device.
  // (Enough lines that there is scrollback to scroll into.)
  for (let i = 0; i < 60; i++) await page.keyboard.type('\r')
  await echoed(hop.termText, /(core-sw1#\s*\n){20}/)
  await page.keyboard.type('sh')
  await expect.poll(ghostText(page)).toBe('ow')
  // xterm drops a scroll made in the same frame as new output (1.9.8 did too): let the echo be drawn.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.evaluate(() => (window as unknown as { __netairaTest: { scroll: (n: number) => void } }).__netairaTest.scroll(-3))
  // xterm scrolls over several frames when smooth scrolling is on.
  await expect(page.getByRole('button', { name: /^Jump to bottom/ })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.evaluate(() => (window as unknown as { __netairaTest: { scroll: (n: number) => void } }).__netairaTest.scroll(0))
  await page.keyboard.type('x')
  await echoed(hop.termText, /core-sw1#shx$/)
  await page.keyboard.press('Control+U')
  await echoed(hop.termText, /core-sw1#\s*$/)

  // At a pager prompt: no ghost.
  await page.keyboard.type('show running-config\r')
  await echoed(hop.termText, /--More--\s*$/)
  expect(await ghostText(page)()).toBe('')
  await expect(page.locator('.hop-hints')).toBeHidden()
  await page.keyboard.type('q')
  await echoed(hop.termText, /core-sw1#\s*$/)
  // → with no ghost goes to the device (cursor movement), and hides nothing.
  await page.evaluate(() => window.netaira.settings.update({ termAutocomplete: false }))
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.type('sh')
  await echoed(hop.termText, /core-sw1#sh$/)
  expect(await ghostText(page)()).toBe('')
  await expect(page.locator('.hop-hints')).toBeHidden()
})

test('Arista EOS: its own command tree and modes', async ({ hop }) => {
  const { page } = hop
  await hop.connect('dist-eos1')
  await page.keyboard.type('show ver')
  await expect.poll(ghostText(page)).toBe('sion')
  await page.keyboard.press('ArrowRight')
  await echoed(hop.termText, /dist-eos1#show version$/)
  await page.keyboard.press('Control+U')
  await page.keyboard.type('configure\r')
  await echoed(hop.termText, /dist-eos1\(config\)#\s*$/)
  await page.keyboard.type('router bg')
  await expect.poll(ghostText(page)).toBe('p')
})

test('keystroke to ghost stays under one frame (work p95 and latency p50 < 16 ms)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  for (const word of ['show ip interface brief', 'show running-config interface Vlan10', 'show ip bgp summary']) {
    // One key at a time, each echoed before the next: the ghost waits for the echo, so a key typed
    // before the previous echo would fold two keystrokes into one sample.
    for (let i = 1; i <= word.length; i++) {
      await page.keyboard.type(word[i - 1]!)
      await echoed(hop.termText, new RegExp(`core-sw1#${word.slice(0, i).trimEnd().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    }
    await page.keyboard.press('Control+U')
    await echoed(hop.termText, /core-sw1#\s*$/)
  }
  const g = await ghost(page)
  const lat = [...g.latencies].sort((a, b) => a - b)
  const work = [...g.work].sort((a, b) => a - b)
  expect(lat.length).toBeGreaterThan(40)
  const at = (xs: number[], q: number) => xs[Math.floor(xs.length * q)]!
  console.log(`autocomplete keydown→ghost: n=${lat.length} p50=${at(lat, 0.5).toFixed(2)}ms p95=${at(lat, 0.95).toFixed(2)}ms; work p95=${at(work, 0.95).toFixed(2)}ms`)
  // The suggestion work is the app's own budget: under a frame for nearly every key. The full
  // keydown→ghost time also waits for the echo and for the CPU, so its tail grows on a busy machine
  // (p95 38 ms with the CPU saturated, 1-8 ms idle): its median is the stable check.
  expect(at(work, 0.95)).toBeLessThan(16)
  expect(at(lat, 0.5)).toBeLessThan(16)
})

test('ghost text waits for the echo: it is never drawn ahead of characters the device has not echoed', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  // Each time the ghost is drawn, note where it is and where the terminal cursor is at that moment.
  await page.evaluate(() => {
    type Raw = { cols: number; buffer: { active: { cursorX: number } }; element?: HTMLElement }
    const w = window as unknown as { __ghostSeen: { left: number; cursor: number }[]; __netairaTest: { raw: () => Raw | null } }
    w.__ghostSeen = []
    const term = w.__netairaTest.raw()!
    const el = term.element!.querySelector<HTMLElement>('.hop-ghost')!
    new MutationObserver(() => {
      if (el.style.display !== 'block') return
      const screen = term.element!.querySelector<HTMLElement>('.xterm-screen')!
      const cell = screen.clientWidth / term.cols
      w.__ghostSeen.push({ left: parseFloat(el.style.left), cursor: screen.offsetLeft + term.buffer.active.cursorX * cell })
    }).observe(el, { attributes: true, attributeFilter: ['style'] })
  })
  for (const ch of 'show ip int') await page.keyboard.type(ch)
  await echoed(hop.termText, /core-sw1#show ip int$/)
  await expect.poll(ghostText(page)).toBe('erface')
  const seen = await page.evaluate(() => (window as unknown as { __ghostSeen: { left: number; cursor: number }[] }).__ghostSeen)
  expect(seen.length).toBeGreaterThan(0)
  for (const s of seen) expect(Math.abs(s.left - s.cursor)).toBeLessThan(1.5)
})

test('? and Tab reach the device byte-exact with the hint list open or a ghost shown; the device’s own ? answer wins (ENGINEER-NATIVE P1-3)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const got: string[] = []
  const onInput = (d: string) => void got.push(d)
  hop.sims.ios.events.on('input', onInput)
  try {
    await page.keyboard.type('show ip ')
    await echoed(hop.termText, /core-sw1#show ip$/)
    const hints = page.locator('.hop-hints')
    // Netaira's model: marked as suggestions, never as the device's word.
    await expect(hints).toBeVisible()
    await expect(hints.locator('.hop-hints-source')).toHaveText('Suggestions')
    expect(await ghostText(page)()).toBe('')
    // Tab with the list open and no ghost: one 0x09, nothing else.
    got.length = 0
    await page.keyboard.press('Tab')
    await expect.poll(() => got.join('')).toBe('\t')
    // ? with the list open: one '?', and the list stays off the device's help for the rest of the line.
    got.length = 0
    await page.keyboard.press('?')
    await expect.poll(() => got.join('')).toBe('?')
    await echoed(hop.termText, /arp\s+IP ARP table[\s\S]*core-sw1#show ip$/)
    await expect(hints).toBeHidden()
    await page.keyboard.type('a')
    await expect(hints).toBeHidden()
    expect(got.join('')).toBe('?a')
    await page.keyboard.press('Control+C')
    await echoed(hop.termText, /core-sw1#\s*$/)
    // Next time at the same point, the list is the device's own words.
    await page.keyboard.type('show ip ')
    await expect(hints).toBeVisible()
    await expect(hints).toHaveAttribute('data-source', 'device')
    await expect(hints.locator('.hop-hints-source')).toHaveText('From the device')
    await expect(hints).toContainText('IP ARP table')
    await page.keyboard.press('Control+U')
    await echoed(hop.termText, /core-sw1#\s*$/)
    // ? with a ghost shown: one '?', the ghost is not typed.
    await page.keyboard.type('show vers')
    await expect.poll(ghostText(page)).toBe('ion')
    got.length = 0
    await page.keyboard.press('?')
    await expect.poll(() => got.join('')).toBe('?')
    await echoed(hop.termText, /version[\s\S]*core-sw1#show vers\s*$/)
    await page.keyboard.press('Control+U')
  } finally {
    hop.sims.ios.events.off('input', onInput)
  }
})

test('the hint list never covers the lines just above a prompt at the bottom (A12, round 3)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show logging\r')
  await echoed(hop.termText, /Log Buffer[\s\S]*core-sw1#\s*$/)
  await page.keyboard.type('sh ip ')
  const hints = page.locator('.hop-hints')
  await expect(hints).toBeVisible()
  await expect(hints).toHaveAttribute('data-place', /^(side|below|inline)$/)
  // Every screen line the list sits beside ends left of it: the output it would hide stays readable.
  const covered = await page.evaluate(() => {
    const term = (window as unknown as { __netairaTest: { raw: () => import('@xterm/xterm').Terminal } }).__netairaTest.raw()
    const screen = term.element!.querySelector('.xterm-screen')!.getBoundingClientRect()
    const box = document.querySelector('.hop-hints')!.getBoundingClientRect()
    const cw = screen.width / term.cols
    const ch = screen.height / term.rows
    const b = term.buffer.active
    const out: string[] = []
    for (let y = 0; y < term.rows; y++) {
      const top = screen.top + y * ch
      if (top + ch <= box.top + 1 || top >= box.bottom - 1) continue
      const text = b.getLine(b.viewportY + y)?.translateToString(true).trimEnd() ?? ''
      if (screen.left + text.length * cw > box.left + 1) out.push(text)
    }
    return out
  })
  expect(covered).toEqual([])
  await shot(page, 'autocomplete-bottom')
  await page.keyboard.press('Control+U')
})

test('Tab and ? pressed before the line is echoed still teach the hints the words for that point', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show ip')
  await echoed(hop.termText, /core-sw1#show ip$/)
  for (const key of ['Space', 'Tab', '?']) await page.keyboard.press(key)
  await echoed(hop.termText, /arp\s+IP ARP table[\s\S]*core-sw1#show ip\s*$/)
  await page.keyboard.press('Control+C')
  await echoed(hop.termText, /core-sw1#\s*$/)
  await page.keyboard.type('show ip ')
  await expect(page.locator('.hop-hints')).toHaveAttribute('data-source', 'device')
})

test('a slow console link, one character at a time: the words go to the point that was asked', async ({ hop }) => {
  const { page } = hop
  const open = new Set<Socket>()
  /** How many more characters the link lets through. */
  let room = Infinity
  const port = await page.evaluate(async () => (await window.netaira.sessions.list()).sessions.find((s) => s.protocol === 'telnet')!.port)
  const slow = createServer((c) => {
    const d = dial(port, '127.0.0.1')
    let out = Buffer.alloc(0)
    const drip = setInterval(() => {
      const n = Math.min(6, room, out.length)
      if (n) c.write(out.subarray(0, n))
      out = out.subarray(n)
      room -= n
    }, 6)
    d.on('data', (b) => (out = Buffer.concat([out, b])))
    c.on('data', (b) => setTimeout(() => d.write(b), 80))
    for (const s of [c, d]) {
      open.add(s)
      s.setNoDelay(true)
      s.on('error', () => {})
      s.on('close', () => (clearInterval(drip), c.destroy(), d.destroy()))
    }
  })
  await new Promise<void>((r) => slow.listen(0, '127.0.0.1', r))
  try {
    await page.evaluate(async (port) => {
      const t = (await window.netaira.sessions.list()).sessions.find((s) => s.protocol === 'telnet')!
      await window.netaira.sessions.save({ ...t, id: undefined, name: 'console', port } as never)
    }, (slow.address() as { port: number }).port)
    await page.reload()
    await showSessions(page)
    await treeRow(page, 'console').first().dblclick()
    // A Telnet login is typed at the device's own prompt.
    for (const [ask, answer] of [[/Username:\s*$/, 'admin'], [/Password:\s*$/, 'admin']] as const) {
      await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(ask)
      await page.keyboard.type(`${answer}\r`)
    }
    await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(/core-sw1#\s*$/)
    const hints = page.locator('.hop-hints')
    await page.keyboard.type('show ip interface')
    for (const key of ['Space', 'Tab', '?']) await page.keyboard.press(key)
    await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(/interface \?[\s\S]*core-sw1#show ip interface\s*$/)
    await page.keyboard.press('Control+C')
    await echoed(hop.termText, /core-sw1#\s*$/)
    await page.keyboard.type('show ip interfa')
    await expect.poll(ghostText(page)).toBe('ce')
    await page.keyboard.type('ce ')
    await expect(hints).toHaveAttribute('data-source', 'device')
    // The same with half of the line on screen when `?` is pressed: the half is not the point asked.
    await page.keyboard.press('Control+C')
    await echoed(hop.termText, /core-sw1#\s*$/)
    room = 'show mac a'.length
    await page.keyboard.type('show mac address-table')
    for (const key of ['Space', 'Tab']) await page.keyboard.press(key)
    await echoed(hop.termText, /core-sw1#show mac a$/)
    await page.keyboard.press('?')
    await page.waitForTimeout(200)
    room = Infinity
    await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(/address-table \?[\s\S]*core-sw1#show mac address-table\s*$/)
    await page.keyboard.press('Control+C')
    await echoed(hop.termText, /core-sw1#\s*$/)
    await page.keyboard.type('show mac address-tab')
    await expect.poll(ghostText(page)).toBe('le')
    await page.keyboard.type('le ')
    await expect(hints).toHaveAttribute('data-source', 'device')
  } finally {
    for (const s of open) s.destroy()
    slow.close()
  }
})
