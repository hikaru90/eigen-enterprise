<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { load } from './+page.server'
  import DriveBrowser from '../../../components/drive-browser.svelte'
  import { docTitle } from '$lib/shell/title'

  let { data }: PageProps<typeof load> = $props()
</script>

<svelte:head><title>{docTitle('Trash', 'Drive')}</title></svelte:head>

<!-- Nobody works on a trashed item: no one-has-this-open avatars here. -->
<DriveBrowser
  folderId={null}
  company={null}
  items={data.items}
  describe={data.describe}
  canEdit={false}
  showToolbar={false}
  trashView
  note="Restore puts an item back where it was. Delete forever can’t be undone."
  emptyText="The trash is empty."
/>
