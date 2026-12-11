<script lang="ts">
  import type { load } from './+page.server'
  import { onMount } from 'svelte'
  import { prefersReducedMotion } from 'svelte/motion'
  import { fly } from 'svelte/transition'
  import { invalidateAll } from 'eigen-sdk/official/ui'
  import { resolve } from 'eigen-sdk/official/ui'
  import { ErrorNotice } from 'eigen-sdk/official/ui'
  import type { ShownError } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../ui/m'
  import { docTitle } from 'eigen-sdk/official/ui'
  import PickerBreadcrumb from '../../../ui/picker/picker-breadcrumb.svelte'
  import PickerGrid from '../../../ui/picker/picker-grid.svelte'
  import { pickerQuery, type PreviewMode } from '../../../ui/picker/types'
  import { brandRequestError, brandShownError } from '../brand-errors'

  /**
   * The brand picker (plan/phase-brand-picker.md §3.3, owner direction
   * "choose your style like an artist on Spotify"): genres → styles →
   * variants, one grid per level, the URL (`?style=`) is the state so the
   * browser's back/forward and the breadcrumb both step back. The final level
   * offers "Choose this style" (owner only).
   */
  let { data }: { data: PageProps<typeof load>['data'] } = $props()

  let mode = $state<PreviewMode>('light')
  let choosing = $state(false)
  let chooseError = $state<ShownError | null>(null)

  const levelTitle = $derived(
    data.current === null
      ? m.brand_picker_pick_direction()
      : data.current.level === 'genre'
        ? m.brand_picker_styles_in({ name: data.current.name })
        : data.current.level === 'style'
          ? m.brand_picker_variants_of({ name: data.current.name })
          : data.current.name,
  )
  const duration = $derived(prefersReducedMotion.current ? 0 : 220)

  onMount(() => {
    // Previews start in the app's own mode; the switch below flips them.
    mode = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  })

  async function choose(nodeId: string): Promise<void> {
    choosing = true
    chooseError = null
    try {
      const response = await fetch('/api/brand/picker/choose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId }),
      })
      if (!response.ok) {
        throw brandRequestError(response.status, await response.text(), m.brand_picker_choosing_what())
      }
      await invalidateAll()
    } catch (err) {
      chooseError = brandShownError(err)
    } finally {
      choosing = false
    }
  }
</script>

<svelte:head>
  <title>{docTitle(m.brand_style_doc_title())}</title>
</svelte:head>

<div class="mt-8 flex w-full flex-col gap-6">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div class="flex flex-col gap-2">
      <PickerBreadcrumb trail={data.trail} />
      <h2 class="text-base font-semibold tracking-tight">{levelTitle}</h2>
      {#if data.active}
        <p class="text-muted-foreground text-sm" data-testid="active-style">
          {m.brand_picker_active_style()}
          {#if data.active.nodeId}
            <a
              class="text-foreground font-medium underline-offset-4 hover:underline"
              href={resolve(`/brand/style${pickerQuery(data.active.nodeId)}` as '/brand')}
            >
              {data.active.path.join(' › ')}
            </a>
          {:else}
            <span class="text-foreground font-medium">{data.active.name}</span>
          {/if}
          ·
          <a
            class="text-foreground font-medium underline-offset-4 hover:underline"
            href={resolve('/brand/system')}
            data-testid="open-design-system">{m.brand_picker_see_design_system()}</a
          >
        </p>
      {:else}
        <p class="text-muted-foreground text-sm" data-testid="active-style">
          {m.brand_picker_no_style()}
        </p>
      {/if}
    </div>
    <div
      class="border-border bg-muted inline-flex rounded-lg border p-0.5 text-sm"
      role="group"
      aria-label={m.brand_picker_preview_mode()}
    >
      {#each ['light', 'dark'] as const as option (option)}
        <button
          type="button"
          aria-pressed={mode === option}
          class="rounded-md px-3 py-1.5 capitalize transition-colors {mode === option
            ? 'bg-background text-foreground shadow-sm'
            : 'text-muted-foreground hover:text-foreground'}"
          onclick={() => (mode = option)}
        >
          {option === 'light' ? m.brand_picker_mode_light() : m.brand_picker_mode_dark()}
        </button>
      {/each}
    </div>
  </header>

  {#key data.current?.id ?? ''}
    <div in:fly={{ y: 16, duration }}>
      {#if data.current?.level === 'variant'}
        {@const node = data.current}
        <section
          class="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
          data-testid="final-style"
        >
          <img
            src={node.preview[mode]}
            alt={mode === 'dark' ? m.brand_picker_preview_dark({ name: node.name }) : m.brand_picker_preview_light({ name: node.name })}
            class="border-border w-full rounded-xl border"
            width="480"
            height="300"
          />
          <div class="flex flex-col gap-4">
            <p class="text-muted-foreground">{node.description}</p>
            {#if data.active?.nodeId === node.id}
              <p class="text-foreground font-medium" data-testid="chosen-notice">
                {m.brand_picker_is_active()}
              </p>
            {:else if data.canChoose}
              <button
                type="button"
                class="bg-primary text-primary-foreground self-start rounded-md px-5 py-2.5 text-sm font-medium disabled:opacity-50"
                disabled={choosing}
                onclick={() => void choose(node.id)}
              >
                {choosing ? m.brand_picker_choosing() : m.brand_picker_choose()}
              </button>
            {:else}
              <p class="text-muted-foreground text-sm">
                {m.brand_picker_owner_only()}
              </p>
            {/if}
            {#if chooseError}
              <ErrorNotice
                class="border-destructive rounded border p-3 text-xs whitespace-pre-wrap"
                error={chooseError.error}
                agent={chooseError.agent}
                attempted="Choosing the company style in the brand picker"
              />
            {/if}
          </div>
        </section>
      {:else}
        <PickerGrid cards={data.children} {mode} />
      {/if}
    </div>
  {/key}
</div>
