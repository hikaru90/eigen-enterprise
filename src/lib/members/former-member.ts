import { m } from '$lib/paraglide/messages.js'

/**
 * How a removed member reads wherever their work shows (Contribute 81f2b4a7):
 * "Ana Silva (former member)" / "Ana Silva (ehemaliges Mitglied)". Someone
 * removed before their name was kept (no former_member row) is "Former member".
 */
export function formerMemberLabel(name: string | null | undefined): string {
  const n = name?.trim()
  return n ? m.former_member_name({ name: n }) : m.former_member_unknown()
}
