<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs arrive in the view model, already resolved by the module (or mailto:/tel:/external) */
  import Check from '@lucide/svelte/icons/check'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { formatCurrency, formatDate, formatNumber, hrefOf, optionOf, shortUrl } from '../format'
  import OptionLabel from '../option-label.svelte'
  import type { RecordAttribute, RecordValue, Ref } from '../types'

  /**
   * One value, drawn for its type: the same in a table cell, on a board card and in the record page's
   * fields. Links (email, phone, url) open on their own and never start an edit. No value draws nothing
   * visible (an empty cell), with "No value" for screen readers.
   */
  let {
    attribute,
    value,
    wrap = false,
  }: {
    attribute: RecordAttribute
    value: RecordValue | undefined
    /** Let long text and many chips wrap (the record page) instead of cutting them off (the table). */
    wrap?: boolean
  } = $props()

  const empty = $derived(value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0))
  const ids = $derived(Array.isArray(value) ? (value as unknown[]).filter((v): v is string => typeof v === 'string') : [])
  const options = $derived(
    attribute.type === 'select' || attribute.type === 'status'
      ? (attribute.type === 'status' ? [value as string] : ids).map((id) => {
          const o = optionOf(attribute, id)
          return { id, title: o?.title ?? id, color: o?.color ?? ('grey' as const) }
        })
      : [],
  )
  const refs = $derived(Array.isArray(value) ? (value as unknown[]).filter((v): v is Ref => typeof v === 'object' && v !== null) : [])
  const line = $derived(wrap ? 'whitespace-pre-wrap break-words' : 'truncate')
  const chips = $derived(wrap ? 'flex flex-wrap gap-1' : 'flex min-w-0 gap-1 overflow-hidden')
  const stop = (e: Event) => e.stopPropagation()
</script>

{#if attribute.type === 'checkbox'}
  <span
    data-slot="checked"
    class={[
      'inline-flex size-4 items-center justify-center rounded-sm',
      value === true ? 'bg-primary text-primary-foreground' : 'bg-card shadow-(--field-shadow-box)',
    ]}
    role="img"
    aria-label={value === true ? m.records_checked() : m.records_unchecked()}
    data-value={value === true ? 'true' : 'false'}
  >
    {#if value === true}<Check class="size-3" aria-hidden="true" />{/if}
  </span>
{:else if empty}
  <span class="sr-only">{m.records_no_value()}</span>
{:else if attribute.type === 'number'}
  <span class="block truncate text-right tabular-nums">{formatNumber(value as number, attribute.config.decimals)}</span>
{:else if attribute.type === 'currency'}
  <span class="block truncate text-right tabular-nums">{formatCurrency(value as number, attribute.config.currency)}</span>
{:else if attribute.type === 'date'}
  <span class="block truncate tabular-nums">{formatDate(value as string, attribute.config.withTime)}</span>
{:else if attribute.type === 'select' || attribute.type === 'status'}
  {#if wrap || options.length === 1}
    <span class={chips}>
      {#each options as option (option.id)}<OptionLabel {...option} />{/each}
    </span>
  {:else}
    <!-- Several in one cell: the first (a wide cell: two) in full, the rest counted, so a row stays one line. -->
    <span class="@container block" title={options.map((o) => o.title).join(', ')}>
      <span class="flex min-w-0 items-center gap-1">
        <OptionLabel {...options[0]} />
        <span class="hidden min-w-0 @[15rem]:flex"><OptionLabel {...options[1]} /></span>
        <span class="shrink-0 text-xs text-muted-foreground tabular-nums @[15rem]:hidden" data-testid="records-options-more">+{options.length - 1}</span>
        {#if options.length > 2}
          <span class="hidden shrink-0 text-xs text-muted-foreground tabular-nums @[15rem]:inline">+{options.length - 2}</span>
        {/if}
      </span>
    </span>
  {/if}
{:else if attribute.type === 'member'}
  <span class={chips}>
    {#each refs as ref (ref.id)}
      <span class="inline-flex min-w-0 shrink-0 items-center gap-1.5 text-sm" data-ref={ref.id}>
        <UserAvatar name={ref.title} image={ref.image ?? null} size="sm" round testid="record-member-avatar" />
        <span class="truncate">{ref.title}</span>
      </span>
    {/each}
  </span>
{:else if attribute.type === 'record'}
  <span class={chips}>
    {#each refs as ref (ref.id)}
      <span
        class="inline-flex min-w-0 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background/60 py-px pr-2 pl-0.5 text-xs leading-5"
        data-ref={ref.id}
      >
        <UserAvatar name={ref.title} image={ref.image ?? null} size="sm" testid="record-ref-avatar" />
        <span class="truncate">{ref.title}</span>
      </span>
    {/each}
  </span>
{:else if attribute.type === 'email'}
  <a class="block {line} text-foreground underline-offset-2 hover:underline" href="mailto:{value}" onclick={stop}>{value}</a>
{:else if attribute.type === 'phone'}
  <a class="block {line} tabular-nums text-foreground underline-offset-2 hover:underline" href="tel:{String(value).replace(/\s+/g, '')}" onclick={stop}
    >{value}</a
  >
{:else if attribute.type === 'url'}
  <a
    class="block {line} text-foreground underline-offset-2 hover:underline"
    href={hrefOf(value as string)}
    target="_blank"
    rel="noopener noreferrer"
    onclick={stop}>{shortUrl(value as string)}</a
  >
{:else if attribute.type === 'ai'}
  <span class="flex min-w-0 items-start gap-1.5">
    <Sparkles class="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-label={m.records_ai_value()} />
    <span class="{line} text-foreground">{value}</span>
  </span>
{:else}
  <span class="block {line}">{value}</span>
{/if}
