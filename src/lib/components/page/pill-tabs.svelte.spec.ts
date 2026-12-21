import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import PillTabs from './pill-tabs.svelte'

/** Tailwind is not loaded in component specs; the component's own <style> is. */
describe('pill-tabs', () => {
  it('the label is one line: its width twin takes no height (else every label sits at the top of its pill)', async () => {
    const { container } = render(PillTabs, {
      props: {
        tabs: [
          { id: 'board', label: 'Board' },
          { id: 'timeline', label: 'Timeline' },
        ],
        current: 'board',
        label: 'View',
        role: 'group',
        onselect: () => {},
      },
    })
    const labels = [...container.querySelectorAll<HTMLElement>('.pill-tabs-label')]
    expect(labels).toHaveLength(2)
    for (const l of labels) {
      const twin = l.querySelector<HTMLElement>('.pill-tabs-reserve')!
      expect(twin.getBoundingClientRect().height).toBe(0)
      const lineHeight = parseFloat(getComputedStyle(l).lineHeight) || parseFloat(getComputedStyle(l).fontSize) * 1.5
      expect(l.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight + 1)
    }
  })

  it('the accessible name is the label once', async () => {
    const { container } = render(PillTabs, {
      props: { tabs: [{ id: 'board', label: 'Board' }], current: 'board', label: 'View', role: 'group', onselect: () => {} },
    })
    expect(container.querySelector('button')?.textContent?.trim()).toBe('Board')
  })
})
