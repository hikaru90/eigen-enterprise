import { and, eq, lt } from 'drizzle-orm'
import { moduleSource } from '$lib/kernel/cloudevents'
import { emitKernelEvent } from '$lib/kernel/events'
import { appKernel } from '$lib/server/boot'
import { getDb } from '$lib/server/db'
import { mailCampaignIdempotency } from '$lib/server/db/email-campaigns.schema'
import { emailPlatform } from '../../../../modules/email/platform/service'
import type { CampaignApiDeps, CampaignIdempotencyStore } from './api-campaigns'
import { createMemoryRateLimiter } from './api-send'
import { dbMailSendStore } from './api-send-store'

const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000

/** Idempotency rows live in Postgres (mail_campaign_idempotency): a retry after a restart still never makes two campaigns. */
export function dbCampaignIdempotencyStore(): CampaignIdempotencyStore {
  return {
    async claim({ keyId, idempotencyKey, requestHash }) {
      const db = getDb()
      await db
        .delete(mailCampaignIdempotency)
        .where(
          and(
            eq(mailCampaignIdempotency.keyId, keyId),
            eq(mailCampaignIdempotency.idempotencyKey, idempotencyKey),
            lt(mailCampaignIdempotency.createdAt, new Date(Date.now() - IDEMPOTENCY_WINDOW_MS)),
          ),
        )
      const [inserted] = await db
        .insert(mailCampaignIdempotency)
        .values({ keyId, idempotencyKey, requestHash, status: 'pending' })
        .onConflictDoNothing()
        .returning({ id: mailCampaignIdempotency.id })
      if (inserted) return { kind: 'claimed', id: inserted.id }
      const [existing] = await db
        .select()
        .from(mailCampaignIdempotency)
        .where(and(eq(mailCampaignIdempotency.keyId, keyId), eq(mailCampaignIdempotency.idempotencyKey, idempotencyKey)))
        .limit(1)
      if (!existing) throw new Error('mail_campaign_idempotency: conflicting row vanished during claim')
      return {
        kind: 'existing',
        id: existing.id,
        requestHash: existing.requestHash,
        status: existing.status,
        responseStatus: existing.responseStatus,
        response: existing.response,
      }
    },
    async finish(id, responseStatus, response) {
      await getDb().update(mailCampaignIdempotency).set({ status: 'done', responseStatus, response }).where(eq(mailCampaignIdempotency.id, id))
    },
    async release(id) {
      await getDb().delete(mailCampaignIdempotency).where(eq(mailCampaignIdempotency.id, id))
    },
  }
}

/** 120 campaign requests per key per minute (in-memory, like /api/mail/send's limiter). */
const limiter = createMemoryRateLimiter({ limit: 120, windowMs: 60_000 })

export function campaignApiDeps(principalId: string): CampaignApiDeps {
  const sendStore = dbMailSendStore()
  return {
    campaigns: async () => emailPlatform().campaigns,
    canSendMail: (keyId) => sendStore.canSendMail(keyId),
    idempotency: dbCampaignIdempotencyStore(),
    limiter,
    // Shown in Overview recent activity as a tool.executed write, like /api/mail/send.
    async audit(entry) {
      const kernel = await appKernel()
      await emitKernelEvent(kernel.eventSink, {
        type: 'tool.executed',
        principalId,
        source: moduleSource('email'),
        payload: { tool: `email.api_campaign_${entry.action}`, auditClass: 'write', ...entry },
      })
    },
  }
}
