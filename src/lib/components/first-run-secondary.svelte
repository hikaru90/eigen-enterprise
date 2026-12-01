<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { HTMLButtonAttributes } from 'svelte/elements'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { Button } from '$lib/components/ui/button'
  import { cn } from '$lib/utils.js'

  /**
   * The quiet action of every first-run act (Skip, Skip for now, Back, Skip this
   * step): the app's ghost Button (sm), muted, under the act's Continue. Same
   * component in the owner onboarding and the member welcome.
   */
  let {
    busy = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { busy?: boolean; children: Snippet } = $props()
</script>

<Button
  variant="ghost"
  size="sm"
  class={cn('text-muted-foreground', className)}
  {...rest}
  disabled={rest.disabled || busy}
  aria-busy={busy}
>
  {#if busy}<LoaderCircle class="animate-spin" strokeWidth={1.75} aria-hidden="true" />{/if}
  {@render children()}
</Button>
