import { mailAnalytics } from '../../../../modules/email/platform/analytics/service'
import type { MailAnalyticsApiDeps } from './api-analytics'
import { dbMailSendStore } from './api-send-store'

export function mailAnalyticsDeps(): MailAnalyticsApiDeps {
  const store = dbMailSendStore()
  return { canSendMail: (keyId) => store.canSendMail(keyId), mailDomain: (keyId) => store.mailDomain(keyId), analytics: mailAnalytics }
}
