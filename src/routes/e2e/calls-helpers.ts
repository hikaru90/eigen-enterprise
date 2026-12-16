import postgres from 'postgres'
import { expect, test, type Browser, type BrowserContext, type Page } from './e2e-test'
import { completeProfileViaApi, profileNames, registerUser } from './test-helpers'

/**
 * Calls S4 proof (plan/video-calls.md "Test strategy"): real browsers against
 * the harness's real livekit-server (playwright.config.ts starts it; joins and
 * leaves reach the console only through LiveKit's signed webhook). Chromium's
 * fake camera/microphone stand in for devices. DM call, decline, missed, a
 * three-person channel call, and a call in its own tab (owner, 2026-11-16):
 * every call opens in a tab of its own, the main tab browses freely while
 * the call goes on, the call tab cannot be navigated away from mid-call, and
 * hanging up closes it. Device pickers. Screenshots go to CALLS_SHOTS
 * (default test-results/calls).
 */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
if (!DATABASE_URL)
  throw new Error(
    'DATABASE_URL not set — the calls e2e sets roles and reads call state in the test DB',
  )

export const SHOTS = process.env.CALLS_SHOTS ?? 'test-results/calls'
const GATEWAY_BASE_URL = `http://127.0.0.1:${process.env.MOCK_GATEWAY_PORT ?? 5199}/v3/compat`
export const DESKTOP = { width: 1280, height: 800 }
export const PHONE = { width: 375, height: 812 }

let _sql: postgres.Sql | null = null
export const sql = () => (_sql ??= postgres(DATABASE_URL!, { prepare: false }))

/**
 * Every calls-*.e2e.ts file calls this at its top level: fake media for that
 * file (launchOptions is worker-scoped: the file gets its own browser) and the
 * DB connection closed when the file is done.
 */
export function callsSuite() {
  test.use({
    launchOptions: {
      args: [
        '--disable-popup-blocking',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
      ],
    },
  })
  test.afterAll(async () => {
    await _sql?.end()
    _sql = null
  })
}

export type Member = { ctx: BrowserContext; page: Page; email: string; id: string; name: string }

/** A signed-in company member in their own browser context, camera + mic allowed. */
export async function member(
  browser: Browser,
  role: 'admin' | 'member',
  name: string,
): Promise<Member> {
  const ctx = await browser.newContext({ viewport: DESKTOP, permissions: ['camera', 'microphone'] })
  const page = await ctx.newPage()
  const { email } = await registerUser(ctx, page, { emailDomain: 'test.eigen' })
  const rows = await sql()`
    update "user" set role = ${role}, name = ${name}, account_kind = 'production', onboarding_completed = true
    where email = ${email} returning id`
  if (rows.length !== 1) throw new Error(`could not set up ${email}`)
  await completeProfileViaApi(page, profileNames(name))
  const saved = await page.request.post('/api/onboarding/provider', {
    data: {
      provider: 'endpoint',
      baseUrl: GATEWAY_BASE_URL,
      apiKey: `e2e-key-${Date.now()}`,
      modelChat: 'mock-chat-model',
      modelEmbedding: 'mock-embed-model',
    },
  })
  expect(saved.status()).toBe(200)
  return { ctx, page, email, id: rows[0].id as string, name }
}

export const conv = (page: Page, title: string) =>
  page
    .getByTestId('messages-list')
    .locator(`[data-testid="messages-conversation"][data-title="${title}"]`)

export async function openMessages(page: Page) {
  await page.goto('/messages')
  await expect(page.getByTestId('messages-live')).toHaveAttribute('data-state', 'live')
}

/** `from` opens a DM with `to` (and says hello, so `to` has it in the list). */
export async function openDm(from: Member, to: Member) {
  await openMessages(from.page)
  await from.page.getByTestId('messages-new-dm').click()
  await from.page.locator(`[data-testid="dm-person"][data-email="${to.email}"]`).check()
  await from.page.getByTestId('dm-start').click()
  await expect(from.page.getByTestId('messages-title')).toContainText(to.name)
  await from.page.getByTestId('messages-composer').fill('Got a minute?')
  await from.page.getByTestId('messages-composer').press('Enter')
  await expect(
    from.page.getByTestId('messages-body').filter({ hasText: 'Got a minute?' }),
  ).toBeVisible()
}

export const CALL_URL = /\/calls\/[0-9a-f-]{36}$/

/** Click `trigger` in the member's main tab and follow the call tab it opens. */
export async function callTabFrom(m: Member, trigger: () => Promise<void>): Promise<Page> {
  const before = m.page.url()
  const [tab] = await Promise.all([m.ctx.waitForEvent('page'), trigger()])
  await tab.waitForURL(CALL_URL)
  // The main tab stays where it was: the call never runs in it.
  expect(m.page.url()).toBe(before)
  await expect(m.page.getByTestId('call-view')).toHaveCount(0)
  return tab
}

/** Click Call in the open conversation; the call opens in its own tab. */
export async function startCall(caller: Member): Promise<{ id: string; tab: Page }> {
  await expect(caller.page.getByTestId('messages-call')).toHaveAttribute('data-live', 'false')
  const tab = await callTabFrom(caller, () => caller.page.getByTestId('messages-call').click())
  const id = new URL(tab.url()).pathname.split('/').pop()!
  await expect(tab.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
  // Full-screen: no app shell, nothing to wander off to mid-call.
  await expect(tab.getByTestId('shell-nav-messages')).toHaveCount(0)
  return { id, tab }
}

/** The incoming-call toast for this call, on whatever nucleus page the callee is on. */
export const toast = (page: Page, callId: string) =>
  page.locator(`[data-testid="incoming-call"][data-call-id="${callId}"]`)

/** Accept on the toast: the call opens (and is answered) in its own tab. */
export async function accept(m: Member, callId: string): Promise<Page> {
  const ring = toast(m.page, callId)
  const tab = await callTabFrom(m, () => ring.getByTestId('incoming-call-accept').click())
  expect(new URL(tab.url()).pathname).toBe(`/calls/${callId}`)
  await expect(ring).toHaveCount(0)
  await expect(tab.getByTestId('call-view')).toHaveAttribute('data-phase', 'connected')
  return tab
}

/** Hang up: the call tab the app opened closes itself. */
export async function hangUp(tab: Page) {
  await Promise.all([tab.waitForEvent('close'), tab.getByTestId('call-hangup').click()])
}

export const remoteTiles = (page: Page) =>
  page.locator('[data-testid="call-tile"][data-local="false"][data-kind="camera"]')

/** Each of `names` is in the grid as a remote camera tile whose <video> is really decoding frames. */
export async function expectRemoteVideo(page: Page, names: string[]) {
  const tiles = remoteTiles(page)
  await expect(tiles).toHaveCount(names.length, { timeout: 30_000 })
  for (const n of names)
    await expect(tiles.getByTestId('call-tile-name').filter({ hasText: n })).toHaveCount(1)
  await expect(tiles.locator('[data-testid="call-video"]')).toHaveCount(names.length)
  await expect
    .poll(
      () =>
        tiles
          .locator('[data-testid="call-video"]')
          .evaluateAll((vs) => vs.filter((v) => (v as HTMLVideoElement).videoWidth > 0).length),
      { timeout: 30_000, message: 'remote <video> elements with frames (videoWidth > 0)' },
    )
    .toBe(names.length)
  // And it keeps playing: every remote video decodes new frames (not one frame, then paused).
  const frames = () =>
    tiles
      .locator('[data-testid="call-video"]')
      .evaluateAll((vs) =>
        vs.map((v) => (v as HTMLVideoElement).getVideoPlaybackQuality().totalVideoFrames),
      )
  const before = await frames()
  await expect
    .poll(async () => (await frames()).filter((n, i) => n > before[i] + 10).length, {
      timeout: 15_000,
      message: 'remote videos still decoding new frames',
    })
    .toBe(names.length)
}

/** The call as stored: its state and who the webhook saw join. */
export async function stored(callId: string) {
  const [call] = await sql()`select state from "call" where id = ${callId}`
  const people =
    await sql()`select user_id, joined_at, left_at, response from call_participant where call_id = ${callId}`
  return { state: call?.state as string | undefined, people }
}

/** The conversation's call lines (structured data on the row, never parsed from text). */
export const callLines = (page: Page) => page.getByTestId('messages-call-line')

/** Exactly these people are in the room right now, as LiveKit's webhook told the console. */
export async function inRoom(callId: string, ids: string[]) {
  const live = await stored(callId)
  expect(live.state).toBe('active')
  expect(
    live.people
      .filter((p) => p.joined_at !== null && p.left_at === null)
      .map((p) => p.user_id)
      .sort(),
  ).toEqual([...ids].sort())
}
