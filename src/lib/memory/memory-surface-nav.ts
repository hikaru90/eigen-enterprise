import type { Pathname } from '$app/types'
import { canOpen, type Capabilities } from '$lib/access/capabilities'
import { m } from '$lib/paraglide/messages.js'

export type MemorySurfaceTab = 'projects' | 'tasks'

/**
 * The pages under /m/memory and where each belongs (wish b3333130 + 1010d6d6):
 *
 *  - projects   the Projects area (the sidebar's "Projects"): a Getting-Things-Done
 *               view of the tasks and projects the brain derives from thoughts —
 *               two tabs (owner 2026-12-20): Projects (team, the company's projects
 *               as a board, list or timeline; plan/phase-projects-gtd.md) and Tasks
 *               (my tasks from every store in one grouped list), plus the roadmap
 *               and project pages. Not a tracker of its own.
 *  - brain      the company brain's own pages — what it knows (/m/memory/capture),
 *               what it took in, its settings. No sidebar entry and no Projects
 *               tab: reached from the Ask bar's brain icon, ⌘K and Settings.
 *  - questions  the questions page: it belongs to Messages now (its link there);
 *               the address stays so links already sent out land.
 *  - reminders  managing reminders: due ones are rows of Tasks, which link here.
 *
 * Every page keeps its URL. `label` and `description` are messages (en + de).
 */
export const MEMORY_TABS: ReadonlyArray<{
  id: MemorySurfaceTab
  label: () => string
  href: Pathname
  description: () => string
}> = [
  {
    id: 'projects',
    label: () => m.memory_tab_projects(),
    href: '/m/memory/projects',
    description: () => m.memory_tab_projects_line(),
  },
  {
    id: 'tasks',
    label: () => m.memory_tab_tasks(),
    href: '/m/memory/tasks',
    description: () => m.memory_tab_tasks_line(),
  },
]

/** The company brain page's links to its own pages (wish b3333130 §3). */
export const BRAIN_LINKS: ReadonlyArray<{ id: string; label: () => string; href: Pathname }> = [
  { id: 'knows', label: () => m.memory_tab_knows(), href: '/m/memory/capture' },
  { id: 'intake', label: () => m.memory_intake_title(), href: '/m/memory/capture/intake' },
  // The company wiki, read-only (owner, 2026-12-10): every member reads it (brain.wiki_* are member tools).
  { id: 'wiki', label: () => m.brain_link_wiki(), href: '/m/memory/wiki' },
  // The brain at a glance for admins (owner, 2026-12-04): embeddings, graph and wiki per module, two maps.
  // Guarded in $lib/access/capabilities (GUARDED_PAGES), so brainLinks() offers it only to who may open it.
  { id: 'overview', label: () => m.brain_link_overview(), href: '/m/memory/overview' },
  { id: 'settings', label: () => m.brain_link_settings(), href: '/m/memory/settings' },
]

/** The Company brain's links this person may open (their capability set; no tab leads to a 403). */
export function brainLinks(capabilities: Capabilities) {
  return BRAIN_LINKS.filter((l) => canOpen(capabilities, l.href))
}

export type MemorySection = 'projects' | 'brain' | 'questions' | 'reminders'

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

/** Which section a page under /m/memory belongs to (see above). */
export function memorySection(pathname: string): MemorySection {
  const path = pathname.replace(/\/+$/, '')
  if (under(path, '/m/memory/questions')) return 'questions'
  if (under(path, '/m/memory/reminders')) return 'reminders'
  if (BRAIN_LINKS.some((l) => under(path, l.href))) return 'brain'
  return 'projects'
}

/** Which company-brain link is current (the longest matching address: intake is below capture). */
export function activeBrainLink(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '')
  let best: { id: string; len: number } | null = null
  for (const l of BRAIN_LINKS) {
    if (under(path, l.href) && (!best || l.href.length > best.len)) best = { id: l.id, len: l.href.length }
  }
  return best?.id ?? null
}

/** Which Projects tab is current for a pathname (null outside the tabs). */
export function activeMemorySurfaceTab(pathname: string): MemorySurfaceTab | null {
  const path = pathname.replace(/\/+$/, '')
  for (const tab of MEMORY_TABS) {
    if (under(path, tab.href)) return tab.id
  }
  return null
}
