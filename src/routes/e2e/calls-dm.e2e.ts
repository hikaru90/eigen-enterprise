import {
  callsSuite,
  member,
  openDm,
  openMessages,
  startCall,
  toast,
  accept,
  hangUp,
  expectRemoteVideo,
  stored,
  conv,
  callLines,
  SHOTS,
  DESKTOP,
  PHONE,
} from './calls-helpers'
import { expect, test } from './e2e-test'

callsSuite()

test('DM call: ring on another page, accept, both see each other, hang up → "Call, n min" in both DMs', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const suffix = Date.now().toString(36)
  const ann = await member(browser, 'admin', `Ann ${suffix}`)
  const ben = await member(browser, 'member', `Ben ${suffix}`)
  await openDm(ann, ben)

  // Ben is somewhere else entirely (Drive), not in Messages.
  await ben.page.goto('/drive')
  await expect(ben.page.getByTestId('shell-nav-messages')).not.toHaveAttribute(
    'aria-current',
    'page',
  )

  const { id: callId, tab: annCall } = await startCall(ann)
  await expect(annCall.getByTestId('call-status')).toHaveText('Waiting for others to join…')

  const ring = toast(ben.page, callId)
  await expect(ring).toBeVisible()
  await expect(ring.getByTestId('incoming-call-caller')).toHaveText(ann.name)
  await ben.page.screenshot({ path: `${SHOTS}/dm-01-incoming-toast.png` })
  const benCall = await accept(ben, callId)
  await expect(ben.page).toHaveURL(/\/drive/)

  await expectRemoteVideo(annCall, [ben.name])
  await expectRemoteVideo(benCall, [ann.name])
  await expect(annCall.getByTestId('call-status')).toHaveText('2 in the call')
  // The webhook (not the browsers) put both in the call.
  await expect.poll(async () => (await stored(callId)).state).toBe('active')
  const live = await stored(callId)
  expect(
    live.people
      .filter((p) => p.joined_at !== null && p.left_at === null)
      .map((p) => p.user_id)
      .sort(),
  ).toEqual([ann.id, ben.id].sort())

  await annCall.screenshot({ path: `${SHOTS}/dm-02-call-desktop.png` })
  await benCall.setViewportSize(PHONE)
  await expectRemoteVideo(benCall, [ann.name])
  await benCall.screenshot({ path: `${SHOTS}/dm-03-call-phone.png` })

  await hangUp(annCall)
  const ended = benCall.getByTestId('call-ended')
  await expect(ended).toBeVisible()
  await expect(ended).toHaveAttribute('data-reason', 'call_over')
  await expect(ended).toContainText('The call has ended.')
  await benCall.screenshot({ path: `${SHOTS}/dm-04-ended-phone.png` })
  await expect.poll(async () => (await stored(callId)).state).toBe('ended')
  // The call is over: its tab offers Close (the app opened it) and closes.
  await expect(ended.getByTestId('call-back')).toHaveText('Close')
  await Promise.all([benCall.waitForEvent('close'), ended.getByTestId('call-back').click()])

  for (const [who, other] of [
    [ann, ben],
    [ben, ann],
  ] as const) {
    await who.page.setViewportSize(DESKTOP)
    await openMessages(who.page)
    await conv(who.page, other.name).click()
    await expect(callLines(who.page)).toHaveCount(1)
    await expect(callLines(who.page)).toHaveAttribute('data-outcome', 'ended')
    await expect(who.page.getByTestId('messages-call')).toHaveAttribute('data-live', 'false')
  }
  await ann.page.screenshot({ path: `${SHOTS}/dm-05-call-line.png` })

  await ann.ctx.close()
  await ben.ctx.close()
})

test('DM call declined: the caller is told, "Declined call" in the DM', async ({ browser }) => {
  test.setTimeout(180_000)
  const suffix = Date.now().toString(36)
  const ann = await member(browser, 'admin', `Ada ${suffix}`)
  const ben = await member(browser, 'member', `Bob ${suffix}`)
  await openDm(ann, ben)
  await ben.page.goto('/drive')

  const { id: callId, tab: annCall } = await startCall(ann)
  // Ann is really in the room before Bob says no.
  await expect
    .poll(
      async () =>
        (await stored(callId)).people.find((p) => p.user_id === ann.id)?.joined_at ?? null,
    )
    .not.toBeNull()
  const ring = toast(ben.page, callId)
  await expect(ring).toBeVisible()
  await ring.getByTestId('incoming-call-decline').click()
  await expect(ring).toHaveCount(0)
  await expect(ben.page).toHaveURL(/\/drive/)

  await expect(annCall.getByTestId('call-ended')).toHaveAttribute('data-reason', 'call_over')
  await expect(annCall.getByTestId('call-ended')).toContainText('The call was declined.')
  await annCall.screenshot({ path: `${SHOTS}/declined-01-caller.png` })
  expect((await stored(callId)).state).toBe('declined')

  for (const [who, other] of [
    [ann, ben],
    [ben, ann],
  ] as const) {
    await openMessages(who.page)
    await conv(who.page, other.name).click()
    await expect(callLines(who.page)).toHaveCount(1)
    await expect(callLines(who.page)).toHaveAttribute('data-outcome', 'declined')
  }

  await ann.ctx.close()
  await ben.ctx.close()
})
