import { moduleSource } from '$lib/kernel/cloudevents'
import { emitKernelEvent } from '$lib/kernel/events'
import { appKernel } from '$lib/server/boot'
import { emailPlatform } from '../../../../modules/email/platform/service'
import type { CampaignApiDeps, CampaignIdempotencyStore } from './api-campaigns'
import { createMemoryRateLimiter } from './api-send'
import { mailKeyScopes } from '$lib/server/api-keys/mail-scopes'
import { isUserAdmin } from '$lib/server/auth/user-role'
import { dbIdempotencyStore } from './api-v1/idempotency'

/**
 * Idempotency rows live in Postgres, in the one table every mail API shares (mail_api_idempotency, API v1's
 * store): a retry after a restart still never makes two campaigns. Route "campaigns"; the campaign API hashes
 * its own request (action, id, body).
 */
export function dbCampaignIdempotencyStore(): CampaignIdempotencyStore {
  const store = dbIdempotencyStore()
  return {
    async claim({ keyId, idempotencyKey, requestHash }) {
      const claim = await store.claim({ keyId, idempotencyKey, route: 'campaigns', bodyHash: requestHash, now: new Date() })
      if (claim.kind === 'claimed') return claim
      const r = claim.record
      return {
        kind: 'existing',
        id: r.id,
        requestHash: r.bodyHash,
        status: r.status,
        responseStatus: r.responseStatus,
        response: (r.response ?? null) as Record<string, unknown> | null,
      }
    },
    finish: (id, responseStatus, response) => store.finish(id, responseStatus, response),
    release: (id) => store.release(id),
  }
}

/** 120 campaign requests per key per minute (in-memory, like /api/mail/send's limiter). */
const limiter = createMemoryRateLimiter({ limit: 120, windowMs: 60_000 })

export function campaignApiDeps(principalId: string): CampaignApiDeps {
  return {
    campaigns: async () => emailPlatform().campaigns,
    scopes: mailKeyScopes,
    isAdmin: isUserAdmin,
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
