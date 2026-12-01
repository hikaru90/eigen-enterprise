import type { Address } from '$lib/domains/host-status'

/**
 * The company site's address as visitors reach it (wish 2e15fe33). ee's
 * `settings.publicHost` is what the site is *meant* to be served under (on a
 * hosted install the fleet writes a `www.` site host there) — not proof it is
 * served. The page shows a hostname `domains.list` reports as live for the
 * company website; with no host of its own the site lives at the console's
 * address. A public host that isn't live yet shows no link (the Domain card
 * below says why), never a guessed one.
 */
export function liveSiteUrl(args: {
  publicHost: string | null
  consoleHost: string
  addresses: readonly Address[]
}): string | null {
  const live =
    args.addresses.find((a) => a.on && a.host === args.publicHost) ?? args.addresses.find((a) => a.on)
  if (live) return `https://${live.host}`
  if (!args.publicHost) return `https://${args.consoleHost}`
  return null
}

/**
 * The same rule for `website.site_info` (CLI/agent parity): the live host
 * serving the site, or null when the links go to the console (no live host of
 * its own).
 */
export function liveSiteHost(args: {
  publicHost: string | null
  consoleHost: string
  addresses: readonly Address[]
}): string | null {
  const url = liveSiteUrl(args)
  if (!url) return null
  const host = new URL(url).host
  return host === args.consoleHost ? null : host
}
