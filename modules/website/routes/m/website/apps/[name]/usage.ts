import type { ErrorReport } from '$lib/errors/agent-report'
import type { AppUsage } from '$lib/server/ee/usage'
import { ownerRun } from '$lib/server/website/owner-run'
import { appErrorReport } from '../../../../../apps/app-errors'

/** The Usage card's data (website.app_usage): the figures, or why they could not be read. */
export async function loadUsage(
  user: Parameters<typeof ownerRun>[0],
  name: string,
): Promise<{ usage: AppUsage | null; usageError: ErrorReport | null }> {
  try {
    return {
      usage: await ownerRun<AppUsage>(user, 'website.app_usage', { name }),
      usageError: null,
    }
  } catch (err) {
    return {
      usage: null,
      usageError: appErrorReport(err, {
        attempted: `Reading the usage of ${name}`,
        tool: 'website.app_usage',
        input: { name },
      }),
    }
  }
}
