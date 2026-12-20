<script lang="ts">
  import type { Snippet } from 'svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * One stacked field on a settings page (owner, 2026-12-20): label, an
   * optional help line, the control(s) at full width below. `for` ties the
   * label to a single input; a field holding several controls leaves it out.
   */
  let {
    label,
    help,
    optional = false,
    for: forId,
    testid,
    class: className = '',
    children,
  }: {
    label: string
    help?: string | Snippet | null
    optional?: boolean
    for?: string
    testid?: string
    class?: string
    children: Snippet
  } = $props()
</script>

<div class="min-w-0 {className}" data-testid={testid}>
  {#if forId}
    <label for={forId} class="text-sm font-medium"
      >{label}{#if optional}<span class="font-normal text-muted-foreground"> ({m.settings_optional()})</span>{/if}</label
    >
  {:else}
    <p class="text-sm font-medium">
      {label}{#if optional}<span class="font-normal text-muted-foreground"> ({m.settings_optional()})</span>{/if}
    </p>
  {/if}
  {#if typeof help === 'string'}
    <p class="mt-0.5 text-[13px] text-muted-foreground">{help}</p>
  {:else if help}
    <div class="mt-0.5 text-[13px] text-muted-foreground">{@render help()}</div>
  {/if}
  <div class="mt-2.5 min-w-0">{@render children()}</div>
</div>
