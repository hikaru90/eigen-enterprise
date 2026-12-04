import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import OrgPage from './+page.svelte'

/** Company → Org chart shows the company as an organigram, like the AI Co-workers page (979238f6). */
const seat = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  image: null,
  kind: 'human',
  role: 'member',
  title: null,
  accountabilities: [],
  reportsToUserId: null,
  reportsToUserIds: [],
  accountableHuman: null,
  accountableHumans: [],
  enabled: null,
  modelLabel: null,
  ...over,
})

describe('settings/org +page.svelte', () => {
  it('opens on the diagram (tree chart), not the list', async () => {
    const people = [seat('olga', { name: 'Olga', role: 'owner' }), seat('ony', { name: 'Ony', reportsToUserId: 'olga', reportsToUserIds: ['olga'] })]
    render(OrgPage, { data: { people, me: { id: 'ony', canManage: false } }, form: null, params: {} } as never)
    await expect.element(page.getByTestId('org-diagram')).toBeInTheDocument()
    await expect.element(page.getByTestId('org-view-diagram')).toHaveAttribute('aria-pressed', 'true')
    await expect.element(page.getByRole('link', { name: 'Ony' }).first()).toHaveAttribute('href', expect.stringContaining('/settings/org/'))
  })
})
