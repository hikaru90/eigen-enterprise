// Domains as an official module (plan/phase-module-releases.md §10, §11): built by scripts/module-build
// into modules-dist/domains/<version>/ and loaded by the core's module host at boot. Its page
// (/settings/domains, inside the Settings layout) is routes/; its tools are the domains.* seven. It reads
// Email's mail domains and sending mode through port email.mail-domains, the company's server through
// ctx.hosting (ee) and bought domains through ctx.registrar. It imports only the SDK. Internal: the core
// keeps its id in SYSTEM_MODULE_IDS (the loader's `system` seeding refuses an internal module).
import { defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindDomainsContext, hosting, mailDomains, registrar } from './live'
import { domainsManifest } from './manifest'
import { createDomainsTools } from './tools'

export default defineOfficialModule({
  manifest: domainsManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindDomainsContext(ctx)
    return createDomainsTools({
      hosting: hosting(),
      mail: async () => (await mailDomains()).list(),
      bought: () => registrar().bought(),
      hostedMail: async (mailDomain, by) => (await mailDomains()).useHosted(mailDomain, by),
    })
  },
  start: (ctx: OfficialModuleContext) => bindDomainsContext(ctx),
})
