/** Settings → Account's interaction ledger section (interactions-settings.svelte), as the page's load gives it. */
export type InteractionsRun = {
  status: 'pending' | 'running' | 'done' | 'failed'
  counts: Record<string, Record<string, number>>
  error: string | null
}

export type InteractionsSettingsView = {
  included: boolean
  /** Owner and admins only: the latest backfill run (null = never run). */
  admin: { lastRun: InteractionsRun | null } | null
}
