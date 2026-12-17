<script lang="ts">
  import type { PageProps } from './$types'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /** What's new: each release's changes, newest first (kernel.whats_new). */
  let { data }: PageProps = $props()

  const dateOf = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
</script>

<svelte:head>
  <title>{docTitle(m.whats_new_title())}</title>
</svelte:head>

<PageFrame testid="whats-new">
  <PageHeader
    title={m.whats_new_title()}
    description={m.whats_new_running({ version: data.whatsNew.running })}
  />
  {#if data.whatsNew.releases.length === 0}
    <p class="mt-6 text-sm text-muted-foreground">{m.whats_new_empty()}</p>
  {:else}
    <ol class="mt-6 flex max-w-2xl flex-col gap-8">
      {#each data.whatsNew.releases as release (release.version)}
        <li
          id="v{release.version}"
          data-testid="whats-new-release"
        >
          <h2 class="flex items-baseline gap-2 text-base font-medium">
            {release.version}
            <span class="text-sm font-normal text-muted-foreground">{dateOf(release.date)}</span>
          </h2>
          <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
            {#each release.changes as change, i (i)}
              <li>{change}</li>
            {/each}
          </ul>
        </li>
      {/each}
    </ol>
  {/if}
</PageFrame>
