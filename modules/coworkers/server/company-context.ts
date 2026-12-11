import { coworkersHost } from './host'
import type { CompanyContext } from './turns'

/**
 * What a co-worker's prompt says about the company (plan/phase-ai-coworkers.md
 * §5 "company profile and brand voice"): the name every page shows (Settings →
 * Company, else the founding interview's), and the founding interview's
 * answers to "what the company does" (positioning) and its tone of voice.
 * Absent answers stay absent (null): the prompt says the company is not named
 * or leaves the line out — nothing is made up. The brand module's guideline
 * sets are not copied in; a co-worker reads them with the brand.* tools.
 *
 * Read in the co-worker's own database session (a turn has no request).
 */
export async function liveCompanyContext(coworkerId: string): Promise<CompanyContext> {
  // The host reads Settings → Company and the founding interview in the co-worker's own session.
  return coworkersHost().companyContext(coworkerId)
}
