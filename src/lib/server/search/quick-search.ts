import { KernelError } from '$lib/kernel/errors'
import type { QuickSearchEntry } from '$lib/kernel/search-tools'
import type { ToolContext } from '$lib/kernel/types'
import { capabilitiesFor } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { memberUiLocale } from '$lib/server/members/language-db'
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
  const [locale, org, contacts] = await Promise.all([
    memberUiLocale(ctx.principal.id),
    on('coworkers')
      ? ((await kernel.registry.execute('org.chart', {}, ctx)) as { people: OrgSeat[] }).people
      : ([] as OrgSeat[]),
    on('contacts')
      ? ((await kernel.registry.execute('contacts.list', {}, ctx)) as { contacts: ContactSeat[] })
          .contacts
      : ([] as ContactSeat[]),
  ])
  return buildQuickSearchEntries({
    locale,
    manifests: kernel.modules.list(),
    activations,
    capabilities: capabilitiesFor(role),
    org,
    contacts,
  })
}
