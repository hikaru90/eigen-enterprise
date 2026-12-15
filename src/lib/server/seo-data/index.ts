import { aiCredit } from '$lib/server/ai-credit'
import { readDomainsConfig } from '$lib/server/domains/config'
import { createHostedDataForSeo } from './dataforseo'

/** The live pass-through (`ctx.hosting.dataforseo`): the box's EE_DOMAINS_* token, the credit statement kept with the AI credit's. */
export const hostedDataForSeo = createHostedDataForSeo({
  config: () => readDomainsConfig(process.env),
  fetch: (...args) => fetch(...args),
  keepCredit: (statement) => aiCredit.keep(statement),
})
