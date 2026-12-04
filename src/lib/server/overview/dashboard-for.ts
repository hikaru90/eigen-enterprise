import type { RequestEvent } from '@sveltejs/kit'
import type { Inbox } from '$lib/dashboard/inbox'
import type { SectionPrefs } from '$lib/dashboard/sections'
import { loadEmbed } from '$lib/module-host/embed'
import type { PersonRunner } from '$lib/server/org/person-run'
import { loadDashboard, type Dashboard } from './dashboard'

/**
 * Everything the dashboard at `/` shows for one person: the store reads (loadDashboard), the traces
 * module's product signals notice (its embed, which needs the request), and the person's inbox and
 * section choice read through the registry as them (dashboard.inbox, dashboard.sections — the same
 * tools the CLI and the agent use). One builder for the page's first load and GET /api/dashboard
 * (the browser's dashboard cache), so both always show the same thing.
 */
export async function dashboardFor(event: RequestEvent, user: { id: string }, run: PersonRunner): Promise<Dashboard> {
  const [base, signalsNotice, inbox, sections] = await Promise.all([
    loadDashboard(user.id),
    loadEmbed(event, 'traces.signals-notice'),
    run<Inbox>(user, 'dashboard.inbox', {}),
    run<SectionPrefs>(user, 'dashboard.sections', {}),
  ])
  return { ...base, signalsNotice, inbox, sections }
}
