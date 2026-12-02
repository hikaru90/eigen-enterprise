import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import MemoryBrain from './memory-brain.svelte'
import MemoryToast from './memory-toast.svelte'

/**
 * Wish 390d1756: the Ask pill's star is a brain, a "+1" floats off it for every memory the chat
 * saves, and a quiet toast says "Saved to memory" with the gist.
 */
describe('memory-brain.svelte', () => {
  it('shows a brain (lucide Brain), no +1 while nothing was saved', async () => {
    render(MemoryBrain, { saved: null })
    await expect.element(page.getByTestId('assistant-bar-brain')).toBeInTheDocument()
    expect(document.querySelector('.lucide-brain')).not.toBeNull()
    expect(document.querySelector('.lucide-sparkles')).toBeNull()
    expect(document.querySelector('[data-testid="memory-plus-one"]')).toBeNull()
  })

  it('opens the Company brain page when clicked (wish b3333130)', async () => {
    render(MemoryBrain, { saved: null })
    const link = page.getByRole('link', { name: 'Open the company brain' })
    await expect.element(link).toHaveAttribute('href', '/m/memory/capture')
    await expect.element(link.getByTestId('assistant-bar-brain')).toBeInTheDocument()
  })

  it('plays a fresh +1 for every save', async () => {
    const screen = render(MemoryBrain, { saved: { id: 1, source: 'proactive', gist: 'Acme renews in March' } })
    const first = page.getByTestId('memory-plus-one')
    await expect.element(first).toHaveTextContent('+1')
    const node = first.element()
    await screen.rerender({ saved: { id: 2, source: 'brain', gist: null } })
    await expect.poll(() => page.getByTestId('memory-plus-one').element() !== node).toBe(true)
    expect(document.querySelectorAll('[data-testid="memory-plus-one"]').length).toBe(1)
  })

  it('under reduced motion the +1 does not move (an opacity-only animation)', async () => {
    render(MemoryBrain, { saved: { id: 1, source: 'brain', gist: null } })
    const el = page.getByTestId('memory-plus-one').element() as HTMLElement
    // Svelte scopes keyframe names (svelte-xyz-memory-plus-one).
    const name = getComputedStyle(el).animationName
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    expect(name.endsWith(reduced ? 'memory-plus-one-still' : 'memory-plus-one')).toBe(true)
    // The reduced-motion rule swaps in the still (opacity-only) keyframes.
    const reducedRules = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter((r): r is CSSMediaRule => r instanceof CSSMediaRule && r.conditionText.includes('prefers-reduced-motion'))
      .flatMap((r) => [...r.cssRules])
      .filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText.includes('memory-plus-one'))
    expect(reducedRules.some((r) => r.style.animationName.endsWith('memory-plus-one-still'))).toBe(true)
  })
})

describe('memory-toast.svelte', () => {
  it('says nothing until a memory is saved', async () => {
    render(MemoryToast, { saved: null })
    expect(document.querySelector('[data-testid="memory-toast"]')).toBeNull()
  })

  it('says "Saved to memory" with the gist, politely announced', async () => {
    render(MemoryToast, { saved: { id: 1, source: 'proactive', gist: 'Acme renews in March' } })
    const toast = page.getByTestId('memory-toast')
    await expect.element(toast).toHaveTextContent('Saved to memory')
    await expect.element(toast).toHaveAttribute('role', 'status')
    await expect.element(page.getByTestId('memory-toast-gist')).toHaveTextContent('Acme renews in March')
  })

  it('leaves when its fade ends, and a newer save brings it back', async () => {
    const screen = render(MemoryToast, { saved: { id: 1, source: 'brain', gist: null } })
    const toast = page.getByTestId('memory-toast')
    await expect.element(toast).toBeInTheDocument()
    toast.element().dispatchEvent(new AnimationEvent('animationend', { animationName: 'memory-toast' }))
    await expect.element(toast).not.toBeInTheDocument()
    await screen.rerender({ saved: { id: 2, source: 'brain', gist: 'Board meets Friday' } })
    await expect.element(page.getByTestId('memory-toast-gist')).toHaveTextContent('Board meets Friday')
  })
})
