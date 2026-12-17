import { m } from '$lib/paraglide/messages.js'
import type { UpgradeInfo } from '$lib/server/ee/client'

/**
 * A failed update is the owner's to look at (plan/phase-upgrades.md §6.4 step 7): Overview →
 * Needs you shows how the newest update ended while it did not hold — refused, failed, or rolled
 * back to the release before — until a later update ends well.
 */

export type UpdateNotice = { kind: 'failed' | 'rolled-back'; text: string; href: '/settings/updates' }

const VERSION = /^eigenenterprise-(\d+\.\d+\.\d+)-/

export function updateNotice(info: UpgradeInfo): UpdateNotice | null {
  const o = info.lastOutcome
  if (!o || o.ok) return null
  const version = VERSION.exec(o.release)?.[1] ?? o.release
  const why = o.reason ?? m.update_notice_no_reason()
  return o.rolledBack
    ? { kind: 'rolled-back', text: m.update_notice_rolled_back({ version, why }), href: '/settings/updates' }
    : { kind: 'failed', text: m.update_notice_failed({ version, why }), href: '/settings/updates' }
}
