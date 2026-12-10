import { moduleSource } from '$lib/kernel/cloudevents'
import { emitKernelEvent } from '$lib/kernel/events'
import { appKernel } from '$lib/server/boot'
import { mailKeyScopes } from '$lib/server/api-keys/mail-scopes'
import { companyMail } from '.'
import { emailPlatform } from '../../../../modules/email/platform/service'
import { TemplateError, TemplateRenderError } from '../../../../modules/email/platform/templates/service'
import { createMemoryRateLimiter, TemplateInvalid, TemplateNotFound, type MailSendDeps, type MailSendStore } from './api-send'
import { dbIdempotencyStore } from './api-v1/idempotency'

/** What a finished /api/mail/send keeps for its replays (the sent-mail log row and what happened to it). */
type SendReplay = { messageId: string | null; logId: string; sendStatus: string }

/**
 * Idempotency rows live in Postgres, in the one table every mail API shares (mail_api_idempotency, route
 * "POST /api/mail/send"), so a retry after a restart still never sends twice. The older mail_api_send table
 * (0096/0114) is no longer read or written; it is dropped by a later `-- ee:contract` migration.
 */
export function dbMailSendStore(): MailSendStore {
  const store = dbIdempotencyStore()
  return {
    // One read of the key's mail scopes for every mail API (src/lib/server/api-keys/mail-scopes.ts).
    canSendMail: async (keyId) => (await mailKeyScopes(keyId))?.mailSend === true,
    mailDomain: async (keyId) => (await mailKeyScopes(keyId))?.mailDomain ?? null,
    async claim({ keyId, idempotencyKey, bodyHash }) {
      const claim = await store.claim({ keyId, idempotencyKey, route: 'POST /api/mail/send', bodyHash, now: new Date() })
      if (claim.kind === 'claimed') return claim
      const r = claim.record
      const replay = (r.response ?? null) as SendReplay | null
      return {
        kind: 'existing',
        id: r.id,
        bodyHash: r.bodyHash,
        status: r.status === 'done' ? 'sent' : 'pending',
        logId: replay?.logId ?? null,
        sendStatus: replay?.sendStatus ?? null,
      }
    },
    markSent: (id, result) => store.finish(id, 200, result satisfies SendReplay),
    release: (id) => store.release(id),
  }
}

/** 60 mails per key per minute (in-memory; see createMemoryRateLimiter). */
const limiter = createMemoryRateLimiter({ limit: 60, windowMs: 60_000 })

export function mailSendDeps(principalId: string): MailSendDeps {
  return {
    mail: companyMail(),
    async renderTemplate(templateId, variables) {
      try {
        return await emailPlatform().templates.render(templateId, variables)
      } catch (err) {
        if (err instanceof TemplateError) throw new TemplateNotFound()
        if (err instanceof TemplateRenderError) {
          throw new TemplateInvalid(err.problems.length > 0 ? `${err.message} ${err.problems.join(' ')}` : err.message, err.missing)
        }
        throw err
      }
    },
    store: dbMailSendStore(),
    limiter,
    // Shown in Overview recent activity as a tool.executed write.
    async audit(entry) {
      const kernel = await appKernel()
      await emitKernelEvent(kernel.eventSink, {
        type: 'tool.executed',
        principalId,
        source: moduleSource('email'),
        payload: { tool: 'email.api_send', auditClass: 'write', ...entry },
      })
    },
  }
}
