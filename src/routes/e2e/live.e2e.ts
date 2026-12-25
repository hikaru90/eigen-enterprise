import postgres from 'postgres'
import { expect, test } from './e2e-test'
import { registerUser } from './test-helpers'

/** The live channel ($lib/live/wire.ts) end to end: a tab connects, and a signal for the person reaches it. */

const DATABASE_URL = process.env.DATABASE_URL?.trim()
test.skip(!DATABASE_URL, 'DATABASE_URL not set — the signal is announced in the dev DB')

test('an open page hears at once that its bell changed, and nobody else’s', async ({ page, context }) => {
  const sql = postgres(DATABASE_URL!, { prepare: false, max: 1 })
  try {
    const { email } = await registerUser(context, page, { emailDomain: 'test.eigen' })
    const [me] = await sql<{ id: string }[]>`select id from "user" where email = ${email}`
    const frames: string[][] = []
    // Only a socket the server accepted counts: a refused one opens and closes without a frame.
    page.on('websocket', (ws) => {
      if (new URL(ws.url()).pathname === '/api/live') ws.on('framereceived', (f) => frames.push(JSON.parse(String(f.payload)).topics))
    })
    await page.goto('/messages')
    const announce = (to: string, topic: string) => sql`select pg_notify('ee_live', ${JSON.stringify({ to, topic })})`
    // The tab connects some time after the page shows: announce until it hears.
    await expect(async () => {
      await announce('someone-else', 'not-mine')
      await announce(me.id, 'bell')
      await expect.poll(() => frames.flat(), { timeout: 1000 }).toContain('bell')
    }).toPass({ timeout: 30_000 })
    expect(frames.flat()).not.toContain('not-mine')
  } finally {
    await sql.end()
  }
})
