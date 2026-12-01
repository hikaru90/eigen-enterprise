import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { FoundingInterviewAnswers, FoundingRecordResult } from '$lib/server/onboarding/founding'
import { WEBSITE_MODULE_ID } from './manifest'

/**
 * website.found_company: the welcome's founding interview (tone of voice,
 * company name, positioning) as one act — the same foundCompanyWebsite the
 * wizard's POST /api/onboarding/founding calls. Owner or admin only, as the
 * person behind the call; the artifacts (website.create_page, …) run as that
 * person through the registry and every publish waits on the approval gate.
 */

export const WEBSITE_FOUNDING_TOOL = 'website.found_company'

/**
 * website.skip_founding: the owner declines the website step of assisted
 * onboarding (or the company already has a website elsewhere). Recorded once
 * for the company; the chat agent stops offering the website from then on.
 */
export const WEBSITE_SKIP_FOUNDING_TOOL = 'website.skip_founding'

export type FoundingPort = {
  isAdmin(userId: string): Promise<boolean>
  /** Throws AlreadyFoundedError when the founding pages exist and no journey is open. */
  found(principal: ToolContext['principal'], answers: FoundingInterviewAnswers): Promise<FoundingRecordResult>
  /** Records that the company skipped the website step (idempotent: the first skip stays). */
  skip(principalId: string): Promise<void>
}

const skipInput = z.object({}).strict()

const input = z
  .object({
    tone: z.string().max(2000).optional(),
    company_name: z.string().max(200).optional(),
    positioning: z.string().max(2000).optional(),
  })
  .strict()

async function livePort(): Promise<FoundingPort> {
  const [{ bootApp }, founding, { isUserAdmin }, { skipWebsiteFounding }] = await Promise.all([
    import('$lib/server/boot'),
    import('$lib/server/onboarding/founding'),
    import('$lib/server/auth/user-role'),
    import('$lib/server/onboarding/assisted'),
  ])
  return {
    isAdmin: isUserAdmin,
    skip: skipWebsiteFounding,
    found: async (principal, answers) => {
      const boot = await bootApp()
      try {
        return await founding.foundCompanyWebsite({
          registry: boot.kernel.registry,
          journeys: boot.journeys,
          eventSink: boot.kernel.eventSink,
          sessionId: `tool:${principal.id}`,
          principal,
          answers,
        })
      } catch (err) {
        if (err instanceof founding.AlreadyFoundedError) throw new KernelError('invalid_input', err.message)
        throw err
      }
    },
  }
}

export function createWebsiteFoundingTools(opts: { port?: () => Promise<FoundingPort> } = {}): ToolDescriptor[] {
  const port = opts.port ?? livePort
  return [
    {
      name: WEBSITE_FOUNDING_TOOL,
      module: WEBSITE_MODULE_ID,
      summary:
        'Found the company website from the founding interview, once: tone of voice, company name and positioning (all optional; all blank = skipped). Creates the tone-of-voice brand page and the home, about and contact pages; publishing them waits for the owner’s approval. Refused when the company is already founded — then change pages with website.update_page.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => 'Founded the company website from the founding interview',
      inputSchema: input,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, raw) => {
        const i = input.parse(raw)
        if (ctx.principal.kind !== 'human') {
          throw new KernelError('no_person', 'The founding interview is a person’s (the owner or an admin); this call runs as no person.')
        }
        const p = await port()
        if (!(await p.isAdmin(ctx.principal.id))) {
          throw new KernelError('permission_denied', 'Only the owner or an admin founds the company website.')
        }
        return p.found(ctx.principal, { tone: i.tone, companyName: i.company_name, positioning: i.positioning })
      },
    },
    {
      name: WEBSITE_SKIP_FOUNDING_TOOL,
      module: WEBSITE_MODULE_ID,
      summary:
        'Skip the website step of onboarding for the company: the owner does not want the founding interview now, or the company already has a website. Once skipped, the chat stops offering to build the website. The pages can still be made any time with website.create_page.',
      auditClass: 'mutate',
      activity: () => 'Skipped the website step of onboarding',
      inputSchema: skipInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, raw) => {
        skipInput.parse(raw)
        if (ctx.principal.kind !== 'human') {
          throw new KernelError('no_person', 'Skipping the website step is a person’s (the owner or an admin); this call runs as no person.')
        }
        const p = await port()
        if (!(await p.isAdmin(ctx.principal.id))) {
          throw new KernelError('permission_denied', 'Only the owner or an admin skips the website step.')
        }
        await p.skip(ctx.principal.id)
        return { skipped: true }
      },
    },
  ]
}
