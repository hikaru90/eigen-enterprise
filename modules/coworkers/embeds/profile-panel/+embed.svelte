<script lang="ts">
  import type { ProfilePanelData } from './+embed.server'
  import { goto, page } from 'eigen-sdk/official/ui'
  import CoworkerProfilePanel from '../../ui/coworker-profile-panel.svelte'

  /** The co-worker the host's address names (`?coworker=`), as a panel; closing it drops the name from the address. */
  let { data }: { data: ProfilePanelData } = $props()

  function close(): void {
    const next = new URL(page.url)
    next.searchParams.delete('coworker')
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the host page's own address, minus `coworker`
    void goto(`${next.pathname}${next.search}${next.hash}`, { replaceState: true, keepFocus: true, noScroll: true })
  }
</script>

{#if data.coworkerId}
  {#key data.coworkerId}
    <CoworkerProfilePanel coworkerId={data.coworkerId} onclose={close} />
  {/key}
{/if}
