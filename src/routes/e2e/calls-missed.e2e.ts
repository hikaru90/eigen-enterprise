import {
  callsSuite,
  member,
  openDm,
  openMessages,
  startCall,
  toast,
  stored,
  conv,
  callLines,
  SHOTS,
} from './calls-helpers'
import { expect, test } from './e2e-test'

callsSuite()

test('DM call nobody answers: rings out, the caller is told, "Missed call" in the DM', async ({
  browser,
}) => {
  // The ring window is 45 s (modules/calls/state.ts RING_TIMEOUT_MS), not shortened for tests.
  test.setTimeout(240_000)
  const suffix = Date.now().toString(36)
  const ann = await member(browser, 'admin', `Amy ${suffix}`)
  const ben = await member(browser, 'member', `Bert ${suffix}`)
  await openDm(ann, ben)
  await ben.page.goto('/drive')

  const { id: callId, tab: annCall } = await startCall(ann)
  const ring = toast(ben.page, callId)
  await expect(ring).toBeVisible()

  // The ring window closes: the toast goes away and the room is closed under the caller.
  await expect(ring).toHaveCount(0, { timeout: 75_000 })
  await expect(annCall.getByTestId('call-ended')).toHaveAttribute('data-reason', 'call_over', {
    timeout: 30_000,
  })
  await expect(annCall.getByTestId('call-ended')).toContainText('Nobody answered.')
  await annCall.screenshot({ path: `${SHOTS}/missed-01-caller.png` })
  expect((await stored(callId)).state).toBe('missed')

  for (const [who, other] of [
    [ann, ben],
    [ben, ann],
  ] as const) {
    await openMessages(who.page)
    await conv(who.page, other.name).click()
    await expect(callLines(who.page)).toHaveCount(1)
    await expect(callLines(who.page)).toHaveAttribute('data-outcome', 'missed')
  }

  await ann.ctx.close()
  await ben.ctx.close()
})
