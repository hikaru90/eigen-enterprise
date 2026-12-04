import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Memory scrolls as one page (wish 7703e12c): the app shell's main pane is the
 * page scroller, and an inner list must hand the wheel back to it once it is at
 * its top. `overscroll-behavior: none` on a wrapper stops that chaining, so the
 * pointer over the lower section could no longer scroll the page up.
 */
const files = [
  'src/routes/(nucleus)/m/memory/capture/+page.svelte',
  'src/routes/(nucleus)/m/memory/tasks/+page.svelte',
  'src/routes/(nucleus)/m/memory/projects/+page.svelte',
  'src/routes/(nucleus)/m/memory/projects/[entityId]/+page.svelte',
  'src/routes/timeline/timeline-shell.svelte',
]

describe('Memory page scrolling', () => {
  it.each(files)('%s never blocks scroll chaining to the page', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/overscroll-(none|contain)/)
  })
})
