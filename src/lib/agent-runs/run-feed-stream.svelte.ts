import {
  applyBatch,
  feedFromSnapshot,
  type FeedState,
  type RunBatch,
  type RunConnection,
  type RunSnapshot,
} from './feed'

/**
 * One run's live feed (D8) for the browser: an EventSource on /api/agent/runs/[id]/events —
 * the snapshot on connect (and again on every reconnect, so the feed is replaced, never
 * doubled), then one batch per durable commit. Shared by the run page (/assistant/[id]) and the
 * assistant panel's History, which shows a run in the panel (wish a517fcd9). The owner calls
 * `open` and `close` from its own mount and handlers.
 */
export class RunFeedStream {
  feed = $state<FeedState>(feedFromSnapshot({ running: false, items: [] }))
  connection = $state<RunConnection>('connecting')

  #source: EventSource | null = null

  open(runId: number): void {
    this.close()
    this.feed = feedFromSnapshot({ running: false, items: [] })
    this.connection = 'connecting'
    const source = new EventSource(`/api/agent/runs/${runId}/events`)
    this.#source = source
    source.addEventListener('open', () => {
      if (this.#source === source) this.connection = 'live'
    })
    source.addEventListener('snapshot', (event) => {
      if (this.#source !== source) return
      this.feed = feedFromSnapshot(JSON.parse((event as MessageEvent<string>).data) as RunSnapshot)
      this.connection = 'live'
    })
    source.addEventListener('batch', (event) => {
      if (this.#source !== source) return
      const batch = JSON.parse((event as MessageEvent<string>).data) as RunBatch
      this.feed = applyBatch(this.feed, batch.items)
    })
    source.addEventListener('end', () => {
      if (this.#source !== source) return
      this.connection = 'ended'
      this.close()
    })
    source.addEventListener('error', () => {
      if (this.#source === source && this.connection !== 'ended') this.connection = 'lost'
    })
  }

  close(): void {
    this.#source?.close()
    this.#source = null
  }
}
