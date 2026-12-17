import type { ToolDescriptor } from './types'
import { z } from 'zod'
import { APP_VERSION } from '$lib/app-version'
import { CHANGELOG, compareVersions } from '$lib/changelog'

/**
 * What's new (owner, 2026-12-17): the changelog of eigenEnterprise releases in plain words
 * (src/lib/changelog.ts), the read behind /whats-new and the bell's "updated" item, so the agent
 * can answer "what changed in the last update?". Releases newer than the one this server runs
 * are not listed (they are not here yet).
 */

export const KERNEL_WHATS_NEW_TOOL_NAMES = ['kernel.whats_new'] as const

const input = z
  .object({ limit: z.number().int().min(1).max(100).optional().describe('How many releases, newest first (default 10).') })
  .strict()

const entrySchema = z.object({ version: z.string(), date: z.string(), changes: z.array(z.string()) })
const outputSchema = z.object({ running: z.string(), releases: z.array(entrySchema) })
export type WhatsNew = z.infer<typeof outputSchema>

export function whatsNew(limit = 10, running = APP_VERSION): WhatsNew {
  return {
    running,
    releases: CHANGELOG.filter((e) => compareVersions(e.version, running) <= 0)
      .slice(0, limit)
      .map((e) => ({ version: e.version, date: e.date, changes: [...e.changes] })),
  }
}

export function createWhatsNewTools(): ToolDescriptor[] {
  return [
    {
      name: 'kernel.whats_new',
      module: 'kernel',
      summary:
        "What changed in eigenEnterprise, newest release first: each release's version, date and changes in plain words (the What's new page, /whats-new), plus the version this server runs. After an upgrade everyone gets a bell item (notifications.inbox, kind update) linking here.",
      auditClass: 'read',
      inputSchema: input,
      outputSchema,
      permission: { roles: ['admin', 'member'] },
      handler: async (_ctx, raw) => whatsNew(input.parse(raw).limit),
    },
  ]
}
