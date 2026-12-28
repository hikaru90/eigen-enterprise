import type { RequestEvent } from '@sveltejs/kit'
import type { Inbox } from '$lib/dashboard/inbox'
import type { SectionPrefs } from '$lib/dashboard/sections'
import type { PersonRunner } from '$lib/server/org/person-run'
import { brainShown } from '$lib/dashboard/dashboard-reads.svelte'
import { loadDashboard, type Dashboard } from './dashboard'
import { dashboardReady } from './dashboard-ready'

/**
 * Everything the dashboard at `/` shows for one person: the store reads (loadDashboard),  and the person's inbox and
 * section choice read through the registry as them (dashboard.inbox, dashboard.sections — the same
 * tools the CLI and the agent use). One builder for the page's first load and GET /api/dashboard
 * (the browser's dashboard cache), so both always show the same thing. `ready` carries what the page's own
 * parts already have (dashboard-ready.ts), so none of them loads in after the page.
 */
export async function dashboardFor(event: RequestEvent, user: { id: string }, run: PersonRunner): Promise<Dashboard> {
  const [base, inbox, sections] = await Promise.all([
    loadDashboard(user.id),
    run<Inbox>(user, 'dashboard.inbox', {}),
    run<SectionPrefs>(user, 'dashboard.sections', {}),
  ])
  const ready = await dashboardReady(user, run, brainShown({ overview: base.overview, sections }))
  return { ...base, inbox, sections, ready }
}
