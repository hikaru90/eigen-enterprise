import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'

vi.mock('$app/paths', () => ({ base: '', resolve: (p: string) => p }))

import type { CompanyProject } from '$lib/server/memory/company-projects'
import CompanyGlance from './company-glance.svelte'

const project = (id: string, over: Partial<CompanyProject> = {}): CompanyProject => ({
  id,
  label: `Project ${id}`,
  owner: { id: 'ann', name: 'Ann' },
  status: 'active',
  roadmap: false,
  focusRank: null,
  deadline: null,
  milestones: [],
  people: [],
  nextAction: null,
  closedThisWeek: 0,
  tasks: { done: 1, total: 4 },
  createdAt: '2026-12-01T00:00:00.000Z',
  completedAt: null,
  gtdGroup: 'active',
  ...over,
})

describe('company glance (the dashboard’s Projects readings)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('active projects, closed this week and the next date read in the dashboard’s own font and text size — no display figures (owner 2026-12-21)', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ projects: [project('p1', { closedThisWeek: 2, deadline: '2099-01-15' }), project('p2', { gtdGroup: 'stalled' })] }),
    )
    render(CompanyGlance, { live: true })
    await expect.element(page.getByTestId('dashboard-glance-active')).toHaveTextContent('2')
    await expect.element(page.getByTestId('dashboard-glance-closed')).toBeInTheDocument()
    await expect.element(page.getByTestId('dashboard-glance-next')).toBeInTheDocument()
    for (const id of ['dashboard-glance-active', 'dashboard-glance-closed', 'dashboard-glance-next']) {
      const cls = page.getByTestId(id).element().className
      // The kit's type scale (owner 2026-12-21): the section size, never a hand-set one.
      expect(cls).toMatch(/\btype-section\b/)
      expect(cls).not.toMatch(/font-display|font-light|text-\[(?:[2-9]\d)px\]|tracking-/)
    }
    // Nothing in the glance uses the second (mono) font.
    expect(page.getByTestId('dashboard-company-glance').element().querySelector('.font-display')).toBeNull()
  })
})
