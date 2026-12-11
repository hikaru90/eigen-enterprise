/**
 * Keeps a compose form's draft saved: each edit (an explicit event from the form) restarts a short
 * wait, then the form is saved; saves never overlap, and one that ran while more was typed is
 * followed by another. A save refused because the draft changed elsewhere stops the saving until the
 * person chooses: nothing here overwrites, and nothing typed is dropped.
 */

export const AUTOSAVE_MS = 1500

export type DraftSaveError = { error: string; agent: unknown }
export type DraftSaveResult<D> =
  | { kind: 'saved'; draft: D }
  /** Saved or being sent elsewhere since this copy. */
  | { kind: 'conflict' }
  /** Sent or deleted elsewhere. */
  | { kind: 'gone' }
  | ({ kind: 'failed' } & DraftSaveError)

export type DraftSaverStatus = 'clean' | 'dirty' | 'saving' | 'saved' | 'failed' | 'conflict' | 'gone'

export class DraftSaver<D> {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private dirty = false
  private blocked = false
  private stopped = false

  constructor(
    private readonly opts: {
      save: () => Promise<DraftSaveResult<D>>
      onsaved: (draft: D) => void
      onstatus: (status: DraftSaverStatus, error: DraftSaveError | null) => void
      delayMs?: number
    },
  ) {}

  /** The person changed something. */
  edited(): void {
    if (this.stopped) return
    this.dirty = true
    if (this.blocked) return
    if (!this.running) this.opts.onstatus('dirty', null)
    this.schedule()
  }

  /** Saves what is unsaved now and waits for it (also for a save already running). */
  async flush(): Promise<void> {
    this.unschedule()
    while (this.running || (this.dirty && !this.blocked && !this.stopped)) {
      const failedBefore = await (this.running ?? this.run()).then(() => this.lastFailed)
      if (failedBefore) return
    }
  }

  /** Save draft: also when nothing was typed yet. */
  saveNow(): Promise<void> {
    if (!this.blocked && !this.stopped) this.dirty = true
    return this.flush()
  }

  /** The person keeps their copy as a draft of its own: saving goes on. */
  unblock(): Promise<void> {
    this.blocked = false
    return this.saveNow()
  }

  /** Waits for a running save only, then holds (the form is being sent or discarded). */
  async hold(): Promise<void> {
    this.unschedule()
    this.blocked = true
    await this.running
  }

  /** The send was refused: saving goes on. */
  resume(): void {
    this.blocked = false
  }

  /** A conflict or a draft that is gone: no more saves until the person chooses. */
  block(status: 'conflict' | 'gone'): void {
    this.unschedule()
    this.blocked = true
    this.opts.onstatus(status, null)
  }

  /** Nothing is saved from here on (sent, discarded). */
  stop(): void {
    this.unschedule()
    this.stopped = true
  }

  private lastFailed = false

  private schedule(): void {
    this.unschedule()
    this.timer = setTimeout(() => void this.flush(), this.opts.delayMs ?? AUTOSAVE_MS)
  }

  private unschedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private run(): Promise<void> {
    this.dirty = false
    this.lastFailed = false
    this.opts.onstatus('saving', null)
    this.running = this.opts
      .save()
      .then((r) => {
        if (r.kind === 'saved') {
          this.opts.onsaved(r.draft)
          this.opts.onstatus(this.dirty ? 'dirty' : 'saved', null)
          return
        }
        this.dirty = true
        this.lastFailed = true
        if (r.kind === 'failed') this.opts.onstatus('failed', { error: r.error, agent: r.agent })
        else this.block(r.kind)
      })
      .finally(() => {
        this.running = null
      })
    return this.running
  }
}
