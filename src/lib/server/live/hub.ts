import { z } from 'zod'
import { ALL_TOPICS } from '$lib/live/wire'

/**
 * Who hears that something changed ($lib/live/wire.ts). A change is announced with pg_notify
 * (./announce.ts), so every app process hears it, both slots of a blue/green switch included, and
 * its hub tells the tabs connected to it. A signal names a topic and nothing else.
 */
export const LIVE_CHANNEL = 'ee_live'

const signal = z.object({
  /** The person whose tabs are told; null: everyone's. */
  to: z.string().min(1).nullable(),
  topic: z.string().min(1).max(200),
})
export type LiveSignal = z.infer<typeof signal>

type Tab = { userId: string; send: (topics: string[]) => void }

export class LiveHub {
  readonly #tabs = new Set<Tab>()

  get size(): number {
    return this.#tabs.size
  }

  add(userId: string, send: (topics: string[]) => void): () => void {
    const tab = { userId, send }
    this.#tabs.add(tab)
    return () => void this.#tabs.delete(tab)
  }

  dispatch(s: LiveSignal): void {
    for (const tab of [...this.#tabs]) {
      if (s.to !== null && s.to !== tab.userId) continue
      try {
        tab.send([s.topic])
      } catch (err) {
        console.error('[live] telling a tab failed', { topic: s.topic, err })
      }
    }
  }

  /** A NOTIFY payload as it arrives. */
  heard(payload: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(payload)
    } catch {
      parsed = undefined
    }
    const s = signal.safeParse(parsed)
    if (s.success) this.dispatch(s.data)
    else console.error('[live] ignoring a malformed signal', payload.slice(0, 200))
  }

  /** LISTEN came back: what was announced meanwhile was not heard. */
  missed(): void {
    this.dispatch({ to: null, topic: ALL_TOPICS })
  }
}

let started: Promise<LiveHub> | null = null

/** This process's hub; the first call starts LISTEN (the core's one listening connection). */
export function liveHub(): Promise<LiveHub> {
  started ??= (async () => {
    const { appSql } = await import('$lib/server/db')
    const hub = new LiveHub()
    await appSql.listen(
      LIVE_CHANNEL,
      (payload) => hub.heard(payload),
      () => hub.missed(),
    )
    return hub
  })().catch((err: unknown) => {
    started = null
    throw err
  })
  return started
}
