<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../../components/drive-browser.svelte'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head><title>{docTitle(m.drive_page_trash_title(), m.module_name_drive())}</title></svelte:head>

<!-- Nobody works on a trashed item: no one-has-this-open avatars here. -->
<DriveBrowser
  folderId={null}
  company={null}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  trashView
  note={m.drive_page_trash_note()}
  emptyText={m.drive_page_trash_empty()}
/>
