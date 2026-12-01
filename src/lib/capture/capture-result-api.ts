import type { CaptureSubmitResult } from '$lib/capture/capture-result-types'

export async function fetchCaptureResult(thoughtId: string): Promise<CaptureSubmitResult> {
  const res = await fetch(`/api/capture/result/${encodeURIComponent(thoughtId)}`)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `Failed to load capture result (${res.status})`)
  }
  const body = (await res.json()) as { thought: CaptureSubmitResult }
  return body.thought
}

export async function deleteCaptureThought(thoughtId: string): Promise<void> {
  const res = await fetch(`/api/thoughts/${encodeURIComponent(thoughtId)}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await res.text())
}

/** Re-files a thought under another category (memory.set_thought_category). */
export async function setCaptureThoughtCategory(thoughtId: string, category: string): Promise<void> {
  const res = await fetch('/api/capture/category', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ thoughtId, category }),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `Changing the category failed (HTTP ${res.status}).`)
  }
}

export async function retryCaptureEnrich(thoughtId: string): Promise<void> {
  const res = await fetch('/api/capture/enrich-retry', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ thoughtId }),
  })
  if (!res.ok) throw new Error(await res.text())
}
