import { companyMail } from '..'
import { createMemoryRateLimiter } from '../api-send'
import { emailPlatform } from '../../../../../modules/email/platform/service'
import { htmlToText } from '../../../../../modules/email/platform/templates/render'
import type { V1SendDeps } from './emails'

/** 60 mails per key per minute, like POST /api/mail/send (in process memory; see createMemoryRateLimiter). */
const limiter = createMemoryRateLimiter({ limit: 60, windowMs: 60_000 })

export function liveV1SendDeps(): V1SendDeps {
  const platform = emailPlatform()
  return {
    mail: companyMail(),
    renderTemplate: (templateId, variables, subject) => platform.templates.render(templateId, variables, subject ? { subject } : {}),
    async contactVariables(email) {
      const c = await platform.audience.findContactByEmail(email)
      return c ? platform.audience.variablesFor(c) : {}
    },
    htmlToText,
    limiter,
  }
}
