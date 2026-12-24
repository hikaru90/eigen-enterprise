import type { ErrorReport } from '$lib/errors/agent-report'
import { compareVersions } from '$lib/changelog'

/** What "Check for new versions" found, by module id (an added module's is x-<id>). */
export type Checked = {
  newer: Record<string, string>
  failed: Record<string, ErrorReport>
  /** The store could not be asked about the added modules. */
  storeFailed: ErrorReport | null
}

/** The version to offer: what the check found, while it is still newer than what runs. */
export function newerThan(checked: Checked | null, id: string, running: string): string | null {
  const version = checked?.newer[id]
  return version !== undefined && compareVersions(version, running) > 0 ? version : null
}
