<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { Snippet } from 'svelte'
  import Brain from '@lucide/svelte/icons/brain'

  /**
   * "The company brain did this" (wish 12-10, Ony: "everything our company brain
   * makes intelligent is marked yellow"): a soft yellow note with the brain's
   * mark — the same yellow brain as the Ask pill — and a small heading. Use it
   * wherever the brain wrote or found something on screen (a mail summary, the
   * to-dos it found, …). The look lives in the `.brain-note` class (layout.css),
   * so it follows the theme's --tone-yellow in light and dark.
   */
  let {
    heading,
    label,
    testid,
    class: className = '',
    children,
  }: {
    /** The small line next to the brain, e.g. "Summary · by the AI". */
    heading: string
    /** The region's accessible name. */
    label?: string
    testid?: string
    class?: string
    children: Snippet
  } = $props()
</script>

<section class="brain-note {className}" aria-label={label ?? heading} data-testid={testid} data-brain-note>
  <Heading level={3} as="h4" class="type-small text-muted-foreground">
    <span class="mark mark-yellow size-5 rounded-full" aria-hidden="true">
      <Brain class="size-3" strokeWidth={2} />
    </span>
    {heading}
  </Heading>
  {@render children()}
</section>
