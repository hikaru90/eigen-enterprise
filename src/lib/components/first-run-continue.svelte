<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { HTMLButtonAttributes } from 'svelte/elements'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { Button } from '$lib/components/ui/button'
  import { cn } from '$lib/utils.js'

  /**
   * The one Continue of every first-run act — the owner's company onboarding and
   * the member welcome alike. The app's primary Button (default variant, lg), so
   * every step's main action looks and behaves the same as everywhere else in the
   * app. While `busy`, a spinner replaces the label (the width stays).
   */
  let {
    busy = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { busy?: boolean; children: Snippet } = $props()
</script>

<Button
  size="lg"
  class={cn('min-w-32', className)}
  {...rest}
  disabled={rest.disabled || busy}
  aria-busy={busy}
>
  {#if busy}
    <LoaderCircle class="animate-spin" strokeWidth={1.75} aria-hidden="true" />
  {:else}
    {@render children()}
  {/if}
</Button>
