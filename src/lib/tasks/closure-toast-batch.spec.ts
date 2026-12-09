import { describe, expect, it } from 'vitest'
import {
  CLOSURE_TOAST_WINDOW_MS,
  emptyClosureToastQueue,
  enqueueClosures,
  takeClosureToast,
  type ClosureToastItem,
} from './closure-toast-batch'

const person = (id: string) => ({ id, name: id.toUpperCase(), picture: null })
const close = (id: string, who: string, title: string | null = null): ClosureToastItem => ({
  id,
  who: person(who),
  title,
  shared: title !== null,
})

describe('closure toast batching', () => {
  it('shows nothing while nothing waits', () => {
    expect(takeClosureToast(emptyClosureToastQueue(), 0).toast).toBeNull()
  })

  it('shows a single close at once, with what Applaud needs', () => {
    const q = enqueueClosures(emptyClosureToastQueue(), [close('c1', 'ana', 'Ship the deck')])
    const { toast, queue } = takeClosureToast(q, 1_000)
    expect(toast).toEqual({ kind: 'single', closure: close('c1', 'ana', 'Ship the deck') })
    expect(queue).toEqual({ pending: [], lastShownAt: 1_000 })
  })

  it('holds closes inside the window and collapses them into one toast after it', () => {
    let q = takeClosureToast(enqueueClosures(emptyClosureToastQueue(), [close('c1', 'ana')]), 0).queue
    q = enqueueClosures(q, [close('c2', 'ana'), close('c3', 'ben')])
    q = enqueueClosures(q, [close('c3', 'ben'), close('c4', 'cy'), close('c5', 'ana')])
    expect(takeClosureToast(q, CLOSURE_TOAST_WINDOW_MS - 1).toast).toBeNull()
    const { toast, queue } = takeClosureToast(q, CLOSURE_TOAST_WINDOW_MS)
    expect(toast).toEqual({ kind: 'many', who: person('ana'), others: 2, tasks: 4 })
    expect(queue.pending).toEqual([])
  })

  it('counts one person’s several closes as no others', () => {
    const q = enqueueClosures(emptyClosureToastQueue(), [close('c1', 'ana'), close('c2', 'ana')])
    expect(takeClosureToast(q, 0).toast).toEqual({ kind: 'many', who: person('ana'), others: 0, tasks: 2 })
  })
})
