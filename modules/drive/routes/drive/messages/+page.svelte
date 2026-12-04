<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../../components/drive-browser.svelte'
  import { getCompanyPresence } from '$lib/presence/company-presence.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data }: PageProps<typeof load> = $props()
  /** Who has which row open (plan/phase-multiplayer-presence.md); null while the presence feed is off. */
  const company = getCompanyPresence()
</script>

<svelte:head><title>{docTitle(m.drive_page_messages_title(), m.module_name_drive())}</title></svelte:head>

<DriveBrowser
  {company}
  folderId={null}
  root={{ label: m.drive_page_messages_title(), href: '/drive/messages' }}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  emptyText={m.drive_page_messages_empty()}
  emptyHint={m.drive_page_messages_empty_hint()}
/>
