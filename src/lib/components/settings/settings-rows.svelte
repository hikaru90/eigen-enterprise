<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { Snippet } from 'svelte'

  /**
   * A titled block of settings rows (owner, 2026-12-20): a small h2, then one
   * bordered list whose rows (SettingsRow) are split by hairlines.
   */
  let {
    title,
    description,
    testid,
    class: className = '',
    footer,
    children,
  }: {
    title?: string | null
    /** A line under the title, about the whole block. */
    description?: string | null
    testid?: string
    class?: string
    /** Under the list, outside its border (a banner, a hint). */
    footer?: Snippet
    children: Snippet
  } = $props()
</script>

<section class="min-w-0 {className}" data-testid={testid}>
  {#if title}<Heading level={2}>{title}</Heading>{/if}
  {#if description}<p class="mt-0.5 type-small text-muted-foreground">{description}</p>{/if}
  <div
    class="divide-y divide-border rounded-lg border border-border bg-card text-card-foreground {title || description
      ? 'mt-3'
      : ''}"
  >
    {@render children()}
  </div>
  {#if footer}<div class="mt-3">{@render footer()}</div>{/if}
</section>
