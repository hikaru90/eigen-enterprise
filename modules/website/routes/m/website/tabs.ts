/**
 * The Website module page's tabs (Apps · Site · Settings) and which one is current: the core's
 * WEBSITE_TABS and currentAreaTab rule (src/lib/shell/area-nav.ts), owned by the module now that its
 * page is on the SDK.
 */
export type WebsiteTab = { id: string; label: string; href: '/m/website' | '/m/website/site' | '/m/website/settings'; match?: readonly string[] }

export const WEBSITE_TABS: readonly WebsiteTab[] = [
  { id: 'apps', label: 'Apps', href: '/m/website', match: ['/m/website/apps'] },
  { id: 'site', label: 'Site', href: '/m/website/site' },
  { id: 'settings', label: 'Settings', href: '/m/website/settings' },
]

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

/** The current tab: its own href (and, but for the area root, pages below it) or a `match` prefix; the longest wins. */
export function currentWebsiteTab(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  let best: { id: string; len: number } | null = null
  const consider = (id: string, prefix: string) => {
    if (!best || prefix.length > best.len) best = { id, len: prefix.length }
  }
  for (const [i, tab] of WEBSITE_TABS.entries()) {
    if (path === tab.href || (i > 0 && under(path, tab.href))) consider(tab.id, tab.href)
    for (const m of tab.match ?? []) if (under(path, m)) consider(tab.id, m)
  }
  return (best as { id: string } | null)?.id ?? null
}
