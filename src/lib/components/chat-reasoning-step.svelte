<script lang="ts">
  import Brain from '@lucide/svelte/icons/brain'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The model's reasoning before a reply (reasoning models such as DeepSeek return it):
   * one quiet, collapsed line above the reply; opened, the reasoning as plain text.
   */
  type Props = {
    content: string
    testid?: string
  }

  let { content, testid = 'reasoning-step' }: Props = $props()
</script>

<details class="group/reasoning my-1 min-w-0" data-testid={testid}>
  <summary
    class="inline-flex min-h-7 cursor-pointer list-none items-center gap-1.5 rounded-md px-1 text-[13px] text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden"
  >
    <Brain class="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
    {m.chat_reasoning()}
    <ChevronRight
      class="size-3.5 shrink-0 transition-transform group-open/reasoning:rotate-90"
      aria-hidden="true"
    />
  </summary>
  <p
    class="mt-1 ml-2 border-l-2 border-border pl-3 text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-break-word"
    data-testid="{testid}-text"
  >{content}</p>
</details>
