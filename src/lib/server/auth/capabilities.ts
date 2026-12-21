import { CAPABILITIES, type Capabilities, type Capability } from '$lib/access/capabilities'
import { isAdminRole, type MemberRole } from '$lib/server/auth/roles'

/**
 * The one place a company role becomes a capability. The route guards ask
 * the same rules (roleCan, requireCapability in require-capability.ts) and
 * the shell gets the whole set (capabilitiesFor), so what the UI offers and
 * what the server allows cannot drift. The Website and Brand pages guard with
 * requireAdmin (require-admin.ts), which is isAdminRole — the rule below;
 * src/routes/(nucleus)/role-aware.spec.ts runs those guards against this set.
 * No database here: safe to import anywhere on the server.
 */
const RULES: Record<Capability, (role: MemberRole | null) => boolean> = {
  'company.manage': isAdminRole,
  'members.manage': isAdminRole,
  // AI co-workers are managed by the people who manage members (coworkers.* writes are admin-only).
  'coworkers.manage': isAdminRole,
  // Everyone's AI usage: owner and admins (a member reads their own, settings.my_ai_usage).
  'ai_usage.view': isAdminRole,
  // No approvals.manage (owner, 2026-11-27, Contribute a8494cc2): the approval-mode
  // settings page is gone; PUT /api/approvals/mode checks isUserAdmin directly.
  // The recovery code unlocks every backup: the owner's alone (D11).
  'backups.manage': (role) => role === 'owner',
  'export.manage': (role) => role === 'owner',
  // Updating the server takes a safety copy first and can be rolled back: owner and admins.
  'updates.manage': isAdminRole,
  // The checks name people, keys and gaps: owner and admins.
  'security.manage': isAdminRole,
  // Switching a plugin off takes it away from the whole company: owner and admins.
  'modules.manage': isAdminRole,
  'website.manage': isAdminRole,
  'brand.extract': isAdminRole,
  // Drive → GitHub (the repos plugin's token form): owner and admins, like its manifest.
  'repos.manage': isAdminRole,
  // Running a Drive folder runs uploaded code on the company's server (sandboxed): owner and admins (owner, 2026-11-20).
  'drive.run_apps': isAdminRole,
  // The archive's holds, its retention setting and the full check (archive.hold/release/set_settings/verify): owner and admins.
  'ledger.manage': isAdminRole,
}

export function roleCan(role: MemberRole | null, capability: Capability): boolean {
  return RULES[capability](role)
}

/** Every capability for a role (null = no member: nothing). */
export function capabilitiesFor(role: MemberRole | null): Capabilities {
  return Object.fromEntries(CAPABILITIES.map((c) => [c, roleCan(role, c)])) as Record<Capability, boolean>
}
