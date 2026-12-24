import type { StoreSubmission } from '../../module-hub/store-wire'

/**
 * What the module store's registry tools answer (plan/phase-module-store.md), fixed before the build so the tools
 * and Settings → Modules are written against the same shapes. All reads and actions: owner or admin (agent may
 * read); store_add, store_install and store_withdraw are always a person's own click.
 *
 *   modules.store_list      {}                                             → StoreListing
 *   modules.store_get       {id}                                           → StoreDetail
 *   modules.store_install   {id, version}   installs or updates            → {id, version, state, sentence}
 *   modules.import          {archive_b64, filename}                        → ImportedModule
 *   modules.store_add       {id, commit, publisher}                        → {submission}
 *   modules.store_withdraw  {id}                                           → {id, withdrawn: true}
 *   modules.secret_set      {id, name, secret}  a key the module declares  → {id, name, set: true}
 */

export type StoreEntry = {
  id: string
  name: string
  description: string
  publisher: string
  version: string
  updatedAt: string
  installs: number
  mine: boolean
  /** The version on this server (from the store or made here); null = not installed. */
  installedVersion: string | null
  /** installed: same or newer here; update: the store has a newer one; blocked: another module here has this id. */
  action: 'install' | 'update' | 'installed' | 'blocked'
}

export type StoreListing = { modules: StoreEntry[]; submissions: StoreSubmission[] }

/**
 * One thing the module may do once installed; `kind` picks the page's own sentence, `value` is the name in it.
 * `audience`: an update opens one of its tools (`value`) to more people; never on a first install.
 */
export type StoreGrant = {
  kind: 'tool' | 'event' | 'network' | 'secret' | 'capability' | 'background' | 'audience'
  value: string
  /** An update grants it newly (always true for a first install). */
  added: boolean
}

export type StoreDetail = {
  entry: StoreEntry
  grants: StoreGrant[]
  /** What it brings: its own tools, each with the sentence its manifest gives. */
  provides: { name: string; summary: string }[]
  /** Why it cannot run on this server (needs a newer eigenEnterprise, names something missing); null = it can. */
  problem: string | null
}

/** A module file someone dropped: unpacked, checked and committed on this server; nothing runs or is shared yet. */
export type ImportedModule = { id: string; name: string; description: string; version: string; commit: string }
