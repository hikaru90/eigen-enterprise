import type { CaptureSubmitResult } from '$lib/capture/capture-result-types'
import { m } from '$lib/paraglide/messages.js'

export type CaptureIndexingListStatus = {
  label: string
  spinning: boolean
  failed: boolean
}

/** List-row badge for recent capture thoughts. */
export function captureIndexingListStatus(
  detail: CaptureSubmitResult | undefined,
  activelyPolling: boolean,
): CaptureIndexingListStatus | null {
  if (!detail || detail.enrichmentComplete) return null

  if (detail.queueStatus === 'awaiting_confirmation') {
    return { label: m.capture_indexing_awaiting_confirmation(), spinning: false, failed: false }
  }
  if (detail.queueStatus === 'failed') {
    return { label: m.capture_indexing_failed(), spinning: false, failed: true }
  }
  if (detail.queueStatus === 'pending') {
    return { label: m.capture_indexing_waiting(), spinning: false, failed: false }
  }
  if (detail.queueStatus === 'processing') {
    return { label: m.capture_indexing_now(), spinning: true, failed: false }
  }
  if (detail.queueStatus === 'complete') {
    return { label: m.capture_indexing_incomplete(), spinning: false, failed: true }
  }
  if (activelyPolling) {
    return { label: m.capture_indexing_background(), spinning: true, failed: false }
  }
  return null
}

/** Detail-card footnote under stored thought summary. */
export function captureIndexingDetailMessage(
  thought: Pick<CaptureSubmitResult, 'enrichmentComplete' | 'queueStatus' | 'queueError'>,
): string | null {
  if (thought.enrichmentComplete) return null

  if (thought.queueStatus === 'awaiting_confirmation') {
    return m.capture_indexing_detail_confirm()
  }
  if (thought.queueStatus === 'pending') {
    return m.capture_indexing_detail_pending()
  }
  if (thought.queueStatus === 'processing') {
    return m.capture_indexing_detail_processing()
  }
  if (thought.queueStatus === 'failed') {
    return thought.queueError
      ? m.capture_indexing_detail_failed_reason({ reason: thought.queueError })
      : m.capture_indexing_failed()
  }
  if (thought.queueStatus === 'complete') {
    return m.capture_indexing_detail_incomplete()
  }
  return m.capture_indexing_detail_background()
}

export function captureIndexingRetryEligible(
  detail: CaptureSubmitResult | undefined,
  listStatus: CaptureIndexingListStatus | null,
): boolean {
  if (!detail || detail.enrichmentComplete) return false
  if (detail.queueStatus === 'awaiting_confirmation') return false
  if (detail.queueStatus === 'failed') return true
  if (detail.queueStatus === 'pending' || detail.queueStatus === 'processing') return true
  if (detail.queueStatus === 'complete') return true
  return listStatus !== null
}
