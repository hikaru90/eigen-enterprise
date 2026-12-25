import { ALL_TOPICS, LIVE_PATH, LIVE_SILENT_MS, type LiveFrame } from './wire'

/**
 * The tab's end of the live channel (./wire.ts). The nucleus layout connects it on mount and closes it
 * on destroy; whoever shows something that changes listens to its topic. Signals of one burst come as
 * one call. After a break every listener is called once: what changed meanwhile was not heard.
 */
export type LiveSocket = Pick<WebSocket, 'close' | 'addEventListener'>
export type LiveEnv = {
  open: () => LiveSocket
  now: () => number
}

const RETRY_MS = [1_000, 2_000, 5_000, 15_000, 30_000]
const BURST_MS = 150
const CHECK_MS = 15_000

export const browserLiveEnv: LiveEnv = {
  open: () => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${LIVE_PATH}`),
  now: () => Date.now(),
}

export class LiveSignals {
  readonly #listeners = new Set<(topics: ReadonlySet<string>) => void>()
  readonly #pending = new Set<string>()
  #env: LiveEnv | null = null
  #socket: LiveSocket | null = null
  #heardAt = 0
  #failures = 0
  #wasOpen = false
  #retry: ReturnType<typeof setTimeout> | undefined
  #burst: ReturnType<typeof setTimeout> | undefined
  #check: ReturnType<typeof setInterval> | undefined

  /** Every burst of signals with its topics (ALL_TOPICS among them: everything); returns the stop. */
  onChange(fn: (topics: ReadonlySet<string>) => void): () => void {
    this.#listeners.add(fn)
    return () => void this.#listeners.delete(fn)
  }

  /** `fn` whenever `topic` changed (or may have). */
  on(topic: string, fn: () => void): () => void {
    return this.onChange((topics) => {
      if (topics.has(topic) || topics.has(ALL_TOPICS)) fn()
    })
  }

  connect(env: LiveEnv = browserLiveEnv): void {
    if (this.#env) return
    this.#env = env
    this.#check = setInterval(() => this.resume(), CHECK_MS)
    this.#open()
  }

  /** The tab is visible or online again (and every CHECK_MS): a connection that went silent is replaced. */
  resume(): void {
    if (!this.#env) return
    if (this.#socket) {
      if (this.#env.now() - this.#heardAt < LIVE_SILENT_MS) return
      this.#drop()
    }
    this.#open()
  }

  close(): void {
    this.#env = null
    clearInterval(this.#check)
    clearTimeout(this.#burst)
    this.#pending.clear()
    this.#wasOpen = false
    this.#failures = 0
    this.#drop()
  }

  #drop(): void {
    clearTimeout(this.#retry)
    const socket = this.#socket
    this.#socket = null
    socket?.close()
  }

  #open(): void {
    if (!this.#env) return
    clearTimeout(this.#retry)
    const env = this.#env
    const socket = env.open()
    this.#socket = socket
    this.#heardAt = env.now()
    socket.addEventListener('open', () => {
      if (this.#socket !== socket) return
      this.#failures = 0
      this.#heardAt = env.now()
      if (this.#wasOpen) this.#signal([ALL_TOPICS])
      this.#wasOpen = true
    })
    socket.addEventListener('message', (e) => {
      if (this.#socket !== socket) return
      this.#heardAt = env.now()
      this.#signal((JSON.parse(String(e.data)) as LiveFrame).topics)
    })
    // A failed connection fires `close` too: one place to try again.
    socket.addEventListener('close', () => {
      if (this.#socket !== socket) return
      this.#socket = null
      const wait = RETRY_MS[Math.min(this.#failures, RETRY_MS.length - 1)]!
      this.#failures += 1
      if (this.#failures > 1) console.warn(`[live] no live connection; trying again in ${wait / 1000} s`)
      this.#retry = setTimeout(() => this.#open(), wait)
    })
  }

  #signal(topics: readonly string[]): void {
    if (topics.length === 0) return
    for (const t of topics) this.#pending.add(t)
    this.#burst ??= setTimeout(() => {
      this.#burst = undefined
      const now = new Set(this.#pending)
      this.#pending.clear()
      for (const fn of [...this.#listeners]) fn(now)
    }, BURST_MS)
  }
}

/** The tab's one live channel (idle until the nucleus layout connects it). */
export const live = new LiveSignals()
