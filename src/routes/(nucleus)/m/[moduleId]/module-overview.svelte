<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageData } from './$types'
  import { resolve } from '$app/paths'
  import { Button } from '$lib/components/ui/button'
  import ModuleSettingsSection from '$lib/components/module-settings-section.svelte'
  import OverviewModule from '$lib/components/overview-module.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { moduleSettingsSlot } from '$lib/shell/module-settings'

  /** The overview of a module with no page of its own at /m/<id> (+page.svelte). */
  let { data }: { data: Extract<PageData, { island: null }> } = $props()
  const slot = $derived(moduleSettingsSlot(data.module.id))
</script>


{#snippet moduleInfo()}
  <p>{data.module.description}</p>
{/snippet}

<PageFrame>
  <PageHeader
    title={data.module.name}
    part={data.module.id}
    status={{ label: data.module.active ? m.modules_status_active() : m.modules_status_not_active(), on: data.module.active }}
    info={data.module.description ? moduleInfo : undefined}
  />

  {#if !data.module.active}
    <section
      class="mt-8 rounded-lg border border-dashed border-border px-5 py-6"
      data-testid="module-inactive"
    >
      <Heading level={3} as="h2">{m.modules_status_not_active()}</Heading>
      <p class="mt-1 text-sm text-foreground/60">
        {m.modules_overview_inactive_body()}
      </p>
      <Button href={resolve('/')} class="mt-4">{m.modules_overview_open_chat()}</Button>
    </section>
  {:else}
    <section class="mt-8" aria-labelledby="results-heading">
      {#if data.module.results.length === 0 && !data.module.note}
        <Heading level={3} as="h2" id="results-heading">{m.modules_overview_results()}</Heading>
        <p class="mt-2 text-sm text-muted-foreground">{m.modules_overview_nothing_yet()}</p>
      {:else}
        <span id="results-heading" class="sr-only">{data.module.resultsTitle}</span>
        <OverviewModule module={data.module} />
      {/if}
    </section>

    <section class="mt-10" aria-labelledby="settings-heading">
      <Heading level={3} as="h2" id="settings-heading" class="mb-2">{m.modules_overview_settings()}</Heading>
      <ModuleSettingsSection {slot} />
    </section>
  {/if}
</PageFrame>
