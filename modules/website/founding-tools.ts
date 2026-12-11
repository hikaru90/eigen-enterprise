import { z } from 'zod'
import {
  authOf,
  companySiteOf,
  toolError,
  type FoundingAnswers as FoundingInterviewAnswers,
  type FoundingResult as FoundingRecordResult,
  type ToolContext,
  type ToolDescriptor,
} from 'eigen-sdk/official'
import { websiteContext } from './context'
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
 * for the company, so the welcome no longer shows the website step.
 */
export const WEBSITE_SKIP_FOUNDING_TOOL = 'website.skip_founding'

export type FoundingPort = {
  isAdmin(userId: string): Promise<boolean>
  /** Refuses (invalid_input) when the founding pages exist and no journey is open. */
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
  const ctx = websiteContext()
  const site = companySiteOf(ctx)
  return {
    // Owner or admin (the core's isUserAdmin rule).
    isAdmin: async (userId) => {
      const role = await authOf(ctx).roleOf(userId)
      return role === 'owner' || role === 'admin'
    },
    skip: (principalId) => site.skipFounding(principalId),
    found: (principal, answers) => site.found(principal, answers),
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
          throw toolError('no_person', 'The founding interview is a person’s (the owner or an admin); this call runs as no person.')
        }
        const p = await port()
        if (!(await p.isAdmin(ctx.principal.id))) {
          throw toolError('permission_denied', 'Only the owner or an admin founds the company website.')
        }
        return p.found(ctx.principal, { tone: i.tone, companyName: i.company_name, positioning: i.positioning })
      },
    },
    {
      name: WEBSITE_SKIP_FOUNDING_TOOL,
      module: WEBSITE_MODULE_ID,
      summary:
        'Skip the website step of onboarding for the company: the owner does not want the founding interview now, or the company already has a website. Use only when the person asks to skip it. The pages can still be made any time with website.create_page.',
      auditClass: 'mutate',
      activity: () => 'Skipped the website step of onboarding',
      inputSchema: skipInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, raw) => {
        skipInput.parse(raw)
        if (ctx.principal.kind !== 'human') {
          throw toolError('no_person', 'Skipping the website step is a person’s (the owner or an admin); this call runs as no person.')
        }
        const p = await port()
        if (!(await p.isAdmin(ctx.principal.id))) {
          throw toolError('permission_denied', 'Only the owner or an admin skips the website step.')
        }
        await p.skip(ctx.principal.id)
        return { skipped: true }
      },
    },
  ]
}
