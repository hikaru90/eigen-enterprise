import { KernelError } from '$lib/kernel/errors'
import type { QuickSearchEntry } from '$lib/kernel/search-tools'
import type { ToolContext } from '$lib/kernel/types'
import { capabilitiesFor } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { memberUiLocale } from '$lib/server/members/language-db'
import { livePrivacy } from '$lib/server/privacy'
import { presentOrgChart } from '$lib/server/privacy/org'
import {
  buildQuickSearchEntries,
  type ContactSeat,
  type OrgSeat,
} from '$lib/shell/quick-search-sources'

/**
 * The live sources of search.quick (wish b932e322): the caller's capabilities (their role),
 * the module registry with activation state, and the people they may see — read through the
 * registry as the same principal (org.chart; contacts.list, which applies contact sharing),
 * each only while its module is on — and their UI language, which module titles are shown in.
 * Privacy mode on: hidden people are not found ($lib/server/privacy/org).
 */
export async function quickSearchSources(ctx: ToolContext): Promise<QuickSearchEntry[]> {
  const role = await getUserRole(ctx.principal.id)
  if (!role)
    throw new KernelError(
      'unknown_principal',
      `search.quick: ${ctx.principal.id} is not a member of the company.`,
    )
  const kernel = await appKernel()
  const activations = await kernel.activations.list()
  const on = (id: string) => activations.get(id) === true
  const [locale, chart, contacts, privacy] = await Promise.all([
    memberUiLocale(ctx.principal.id),
    on('coworkers')
      ? ((await kernel.registry.execute('org.chart', {}, ctx)) as { people: OrgSeat[] }).people
      : ([] as OrgSeat[]),
    on('contacts')
      ? ((await kernel.registry.execute('contacts.list', {}, ctx)) as { contacts: ContactSeat[] })
          .contacts
      : ([] as ContactSeat[]),
    livePrivacy(ctx.principal.id),
  ])
  const org = presentOrgChart(privacy, chart)
  return buildQuickSearchEntries({
    locale,
    manifests: kernel.modules.list(),
    activations,
    capabilities: capabilitiesFor(role),
    org,
    contacts,
  })
}
