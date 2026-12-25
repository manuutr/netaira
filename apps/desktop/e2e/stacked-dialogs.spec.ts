import { expect, MOD, test } from './fixtures'

test('a question over a dialog dims that dialog, and stays above its own dimming', async ({ hop }) => {
  const { page } = hop
  await page.keyboard.press(`${MOD}+N`)
  const form = page.getByRole('dialog', { name: 'New session' })
  await form.locator('input').first().fill('10.1.1.1')
  await page.keyboard.press('Escape')
  const keep = page.getByRole('button', { name: 'Keep editing' })
  await expect(keep).toBeVisible()
  await page.waitForTimeout(300)
  // What a click would reach: over the form, the dimming; on the question, the question.
  const at = await page.evaluate(() => {
    const [under, top] = [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map((d) => ({ d, r: d.getBoundingClientRect() }))
    const hit = document.elementsFromPoint(under!.r.left + 8, under!.r.bottom - 8)
    const mid = document.elementsFromPoint(top!.r.left + top!.r.width / 2, top!.r.top + top!.r.height / 2)
    const scrim = (e: Element) => /bg-scrim/.test(e.className)
    // Pointer events are off under a modal layer, so compare paint order by hand as well.
    const all = [...document.body.querySelectorAll('.bg-scrim')]
    const z = (e: Element) => Number(getComputedStyle(e).zIndex)
    const last = all.at(-1)!
    const above = (a: Element, b: Element) => z(a) > z(b) || (z(a) === z(b) && !!(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING))
    return { dims: above(last, under!.d), clear: above(top!.d, last), hit: hit.some(scrim), mid: scrim(mid[0]!) }
  })
  expect(at).toEqual({ dims: true, clear: true, hit: true, mid: false })
  if (process.env.NETAIRA_SHOTS) await page.screenshot({ path: `${process.env.NETAIRA_SHOTS}/stacked.png` })
})
