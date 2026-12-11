import type { OfficialModuleContext } from './module'

/**
 * The company's directory as an official module may read it (plan/phase-module-repos.md,
 * "auth/principals"): display names of members and of former members, and the member groups
 * (Settings → Members → Groups) with who is in them right now. Observations only. The core owns
 * members and groups; a module that keeps member ids (an owner, a share with a person or a group)
 * shows them through this service, never by reading the core's tables. The core's module host
 * injects it as `ctx.directory` (src/lib/module-host/official-sdk.ts); `directoryOf(ctx)` reads it
 * and fails loud where no host injected one.
 */

/** A member group and its members now. */
export type DirectoryGroup = { id: string; name: string; memberIds: string[] }

export type ModuleDirectory = {
  /** Every member of the company (people and AI co-workers) by user id → their name, else their email. */
  memberNames(): Promise<Map<string, string>>
  /** Removed members by user id → how they read now (never their name: GDPR). */
  formerMemberNames(): Promise<ReadonlyMap<string, string>>
  /** How a removed member the core no longer lists reads, in the language of the current request. */
  formerMemberLabel(): string
  /** Every member group with its members as they are now. */
  groups(): Promise<DirectoryGroup[]>
  /** Appended (calls on the SDK): every member (people and AI co-workers) with name and email, as the member list has them. */
  contacts(): Promise<DirectoryContact[]>
}

/** A member with the address they sign in with (a guest invitation's reply-to; a name's fallback) and their picture's URL (null without one). */
export type DirectoryContact = { id: string; name: string; email: string; image: string | null }

/** What the host adds to a module's context for this service. */
export type WithDirectory = { directory: ModuleDirectory }

/** The directory service of this module's context; throws when the host injected none. */
export function directoryOf(ctx: OfficialModuleContext): ModuleDirectory {
  const directory = (ctx as OfficialModuleContext & Partial<WithDirectory>).directory
  if (!directory)
    throw new Error(`module ${ctx.moduleId}: its context has no directory service (the core's module host injects ctx.directory)`)
  return directory
}
