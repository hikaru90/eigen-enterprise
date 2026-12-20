import type { ShellAttention } from '$lib/kernel/shell-tools'
import { describe, expect, it, vi } from 'vitest'
import { navAttentionOf, navCountsOf } from './nav-attention'
import { NavAttention } from './nav-attention.svelte'

const view = (over: Partial<ShellAttention> = {}): ShellAttention => ({
  counts: [
    { module: 'email', count: 4 },
    { module: 'calls', count: 0 },
    { module: 'calendar', count: 2 },
  ],
  attention: [{ module: 'website', reasons: [{ kind: 'app_failed', subject: 'shop' }] }],
  failed: [],
  ...over,
})

describe('the sidebar figures as AppShell takes them', () => {
  it('numbers by entry id, zeros left out, Messages from its live counter', () => {
    expect(navCountsOf(view(), 7)).toEqual({ messages: 7, email: 4, calendar: 2 })
    expect(navCountsOf(view({ counts: [{ module: 'messages', count: 9 }] }), 0)).toEqual({})
    expect(navCountsOf(null, null)).toEqual({})
  })

  it('marks by entry id, none without figures', () => {
    expect(navAttentionOf(view())).toEqual(['website'])
    expect(navAttentionOf(view({ attention: [] }))).toEqual([])
    expect(navAttentionOf(null)).toEqual([])
  })
})

describe('NavAttention: the newest answer wins', () => {
  it('shows a followed answer once it arrives; an older one arriving late is dropped', async () => {
    const a = new NavAttention()
    let resolveOld!: (v: ShellAttention) => void
    const old = new Promise<ShellAttention>((r) => (resolveOld = r))
    a.follow(old)
    const fresh = Promise.resolve(view({ attention: [] }))
    a.follow(fresh)
    await fresh
    expect(a.view?.attention).toEqual([])
    resolveOld(view())
    await old
    await Promise.resolve()
    expect(a.view?.attention).toEqual([])
  })

  it('refresh asks /api/shell/attention; a failed answer is said loudly and the last figures stay', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(view()), { status: 200 }))
    const a = new NavAttention(fetchFn as unknown as typeof fetch)
    a.refresh()
    await vi.waitFor(() => expect(a.view?.counts).toHaveLength(3))
    expect(fetchFn).toHaveBeenCalledWith('/api/shell/attention', expect.anything())
    fetchFn.mockResolvedValueOnce(new Response('{"error":"down"}', { status: 500 }))
    a.refresh()
    await vi.waitFor(() => expect(log).toHaveBeenCalled())
    expect(a.view?.counts).toHaveLength(3)
    log.mockRestore()
  })
})
