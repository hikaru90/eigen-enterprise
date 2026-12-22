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
  inRoom,
  conv,
  callLines,
  remoteTiles,
  CALL_URL,
  SHOTS,
  PHONE,
} from './calls-helpers'
import { expect, test, type Page } from './e2e-test'

callsSuite()

test('three-person channel call: two accept, everyone sees two remote videos, all leave → one call line', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const suffix = Date.now().toString(36)
  const ann = await member(browser, 'admin', `Ari ${suffix}`)
  const ben = await member(browser, 'member', `Bo ${suffix}`)
  const cat = await member(browser, 'member', `Cy ${suffix}`)
  const channel = `standup-${suffix}`

  // A private channel with just the three of them.
  await openMessages(ann.page)
  await ann.page.getByTestId('messages-new-channel').click()
  await ann.page.locator('#channel-name').fill(channel)
  await ann.page.getByTestId('channel-private').check()
  for (const m of [ben, cat])
    await ann.page
      .getByTestId('channel-invite')
      .locator('label')
      .filter({ hasText: m.email })
      .getByRole('checkbox')
      .check()
  await ann.page.getByTestId('channel-create').click()
  await expect(ann.page.getByTestId('messages-title')).toContainText(channel)

  await ben.page.goto('/drive')
  await cat.page.goto('/calls')

  const { id: callId, tab: annCall } = await startCall(ann)
  const tabs: Page[] = []
  for (const m of [ben, cat]) {
    const ring = toast(m.page, callId)
    await expect(ring).toBeVisible()
    await expect(ring.getByTestId('incoming-call-where')).toHaveText(`Call in #${channel}`)
    tabs.push(await accept(m, callId))
  }
  const [benCall, catCall] = tabs

  await expectRemoteVideo(annCall, [ben.name, cat.name])
  await expectRemoteVideo(benCall, [ann.name, cat.name])
  await expectRemoteVideo(catCall, [ann.name, ben.name])
  await expect(annCall.getByTestId('call-status')).toHaveText('3 in the call')
  await annCall.screenshot({ path: `${SHOTS}/channel-01-call-desktop.png` })
  await catCall.setViewportSize(PHONE)
  await expectRemoteVideo(catCall, [ann.name, ben.name])
  // Three people: a grid sized to the window — on a 375px phone, one column.
  await expect(annCall.getByTestId('call-view')).toHaveAttribute('data-mode', 'grid')
  await expect(catCall.getByTestId('call-grid')).toHaveAttribute('data-columns', '1')
  await catCall.screenshot({ path: `${SHOTS}/channel-02-call-phone.png`, fullPage: true })

  // One leaves: the call goes on for the other two.
  await hangUp(benCall)
  await expectRemoteVideo(annCall, [cat.name])
  await expectRemoteVideo(catCall, [ann.name])
  expect((await stored(callId)).state).toBe('active')

  // Ann leaves: Cy would be alone, and one person is not a call — it ends for Cy too (wish a88020a2).
  await hangUp(annCall)
  const ended = catCall.getByTestId('call-ended')
  await expect(ended).toHaveAttribute('data-reason', 'call_over')
  await expect.poll(async () => (await stored(callId)).state).toBe('ended')
  await Promise.all([catCall.waitForEvent('close'), ended.getByTestId('call-back').click()])

  for (const m of [ann, ben, cat]) {
    await openMessages(m.page)
    await conv(m.page, channel).click()
    await expect(callLines(m.page)).toHaveCount(1)
    await expect(callLines(m.page)).toHaveAttribute('data-outcome', 'ended')
  }
  await ann.page.screenshot({ path: `${SHOTS}/channel-03-call-line.png` })

  await ann.ctx.close()
  await ben.ctx.close()
  await cat.ctx.close()
})

test('a call runs in its own tab: the main tab browses freely, the call tab cannot be left mid-call; devices can be chosen', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const suffix = Date.now().toString(36)
  const ann = await member(browser, 'admin', `Ava ${suffix}`)
  const ben = await member(browser, 'member', `Bill ${suffix}`)
  await openDm(ann, ben)
  await ben.page.goto('/drive')

  const { id: callId, tab: annCall } = await startCall(ann)
  await expect(toast(ben.page, callId)).toBeVisible()
  const benCall = await accept(ben, callId)
  await expectRemoteVideo(annCall, [ben.name])
  await expectRemoteVideo(benCall, [ann.name])
  // Two people: the other person fills the stage, I am the small self view.
  await expect(annCall.getByTestId('call-view')).toHaveAttribute('data-mode', 'pair')
  await expect.poll(async () => (await stored(callId)).state).toBe('active')

  // The main tabs browse the app — in-app navigation, no reloads — and stay clean.
  await ann.page.getByTestId('shell-nav-email').click()
  await ann.page.waitForURL(/\/m\/email/)
  await ben.page.getByTestId('shell-nav-messages').click()
  await ben.page.waitForURL(/\/messages/)
  for (const m of [ann, ben]) {
    await expect(m.page.getByTestId('call-view')).toHaveCount(0)
    await expect(m.page.getByTestId('mini-call')).toHaveCount(0)
  }
  await ann.page.screenshot({ path: `${SHOTS}/tab-01-main-tab-email.png` })
  // The calls go on in their tabs.
  for (const [tab, other] of [
    [annCall, ben],
    [benCall, ann],
  ] as const) {
    await expect(tab.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
    await expectRemoteVideo(tab, [other.name])
  }
  await inRoom(callId, [ann.id, ben.id])

  // The main tab knows I am in a call (another tab): Join on /calls brings
  // the call's tab to the front instead of loading the call a second time.
  await annCall.evaluate(() => ((window as unknown as { __callTabMark: number }).__callTabMark = 1))
  await ann.page.getByTestId('shell-nav-calls').click()
  await ann.page.waitForURL(/\/calls$/)
  const join = ann.page
    .locator(`[data-testid="calls-live-item"][data-id="${callId}"]`)
    .getByTestId('calls-join')
  await expect(join).toHaveText('Rejoin')
  const pages = ann.ctx.pages().length
  await join.click()
  await expect(ann.page.getByTestId('calls-join-error')).toHaveCount(0)
  expect(ann.ctx.pages()).toHaveLength(pages)
  expect(
    await annCall.evaluate(() => (window as unknown as { __callTabMark?: number }).__callTabMark),
  ).toBe(1)
  await expect(annCall.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
  // One call at a time across tabs: a meeting cannot be started from the main tab.
  await openNewCall(ann.page)
  // Who: the guest picker (a search for colleagues and addresses); pick Bill from its list.
  await ann.page.getByLabel('Guests', { exact: true }).click()
  await ann.page.getByPlaceholder('Add people by name or email').fill(ben.name)
  await ann.page.getByRole('option', { name: ben.name }).click()
  await ann.page.keyboard.press('Escape')
  await ann.page.getByTestId('new-call-submit').click()
  await expect(ann.page.getByTestId('new-call-error')).toContainText("You're already in a call")
  expect(ann.ctx.pages()).toHaveLength(pages)
  await ann.page.keyboard.press('Escape')

  // In the call tab, navigating away is refused while the call is live.
  await annCall.evaluate(() => {
    const a = document.createElement('a')
    a.href = '/drive'
    a.textContent = 'Drive'
    a.dataset.testid = 'stray-link'
    document.body.append(a)
  })
  await annCall.getByTestId('stray-link').click()
  await expect(annCall.getByTestId('call-tab-notice')).toHaveText(
    "You're in a call. Hang up first to leave it.",
  )
  expect(new URL(annCall.url()).pathname).toBe(`/calls/${callId}`)
  await expect(annCall.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
  await annCall.screenshot({ path: `${SHOTS}/tab-02-leave-blocked.png` })
  // Closing the tab asks first (the browser's own "leave this page?"); staying keeps the call.
  const asked = annCall.waitForEvent('dialog')
  await annCall.close({ runBeforeUnload: true })
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  expect(annCall.isClosed()).toBe(false)
  await expect(annCall.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
  await inRoom(callId, [ann.id, ben.id])

  // Mute in the call tab: Ben sees it.
  await annCall.getByTestId('call-mic').click()
  await expect(annCall.getByTestId('call-mic')).toHaveAttribute('data-on', 'false')
  await expect(remoteTiles(benCall)).toHaveAttribute('data-muted', 'true')

  // Devices (Chromium's fake devices): another microphone; remembered in this browser.
  await annCall.getByTestId('call-devices-toggle').click()
  const micSelect = annCall.getByTestId('call-device-audioinput')
  await expect(micSelect).toBeVisible()
  const mics = await micSelect
    .locator('option')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
  expect(mics.length).toBeGreaterThan(1)
  const otherMic = mics.find((id) => id !== 'default' && id !== 'communications')!
  await micSelect.selectOption(otherMic)
  await expect(micSelect).toHaveValue(otherMic)
  await expect(annCall.getByTestId('call-device-problem')).toHaveCount(0)
  // Chromium can route call sound to a chosen speaker (setSinkId): no "cannot choose" note.
  await expect(annCall.getByTestId('call-speaker-unsupported')).toHaveCount(0)
  await expect(annCall.getByTestId('call-device-videoinput')).toBeVisible()
  await annCall.screenshot({ path: `${SHOTS}/tab-03-devices-desktop.png` })
  const remembered = await annCall.evaluate(() => localStorage.getItem('ee.calls.devices'))
  expect(JSON.parse(remembered ?? '{}')).toMatchObject({ audioinput: otherMic })
  // The call goes on after the switch: Ben still gets Ann's video.
  await expectRemoteVideo(benCall, [ann.name])

  // Hang up: Ann's call tab closes, the DM call ends for both, and the main
  // tab may start calls again.
  await hangUp(annCall)
  await expect(benCall.getByTestId('call-ended')).toHaveAttribute('data-reason', 'call_over')
  await expect.poll(async () => (await stored(callId)).state).toBe('ended')
  await openNewCall(ann.page)
  // Who: the guest picker (a search for colleagues and addresses); pick Bill from its list.
  await ann.page.getByLabel('Guests', { exact: true }).click()
  await ann.page.getByPlaceholder('Add people by name or email').fill(ben.name)
  await ann.page.getByRole('option', { name: ben.name }).click()
  await ann.page.keyboard.press('Escape')
  const [meetingTab] = await Promise.all([
    ann.ctx.waitForEvent('page'),
    ann.page.getByTestId('new-call-submit').click(),
  ])
  await meetingTab.waitForURL(CALL_URL)
  await expect(meetingTab.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
  expect(new URL(ann.page.url()).pathname).toBe('/calls')
  await hangUp(meetingTab)

  await ann.ctx.close()
  await ben.ctx.close()
})

/**
 * New call: a click can land while the Live now list re-renders the header (the call tab's presence comes in), so
 * the dialog is opened until it shows instead of assuming the first click took.
 */
async function openNewCall(page: Page) {
  await expect(async () => {
    await page.getByTestId('calls-new-call').click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 30_000 })
}
