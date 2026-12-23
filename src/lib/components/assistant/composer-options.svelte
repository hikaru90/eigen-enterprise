<script lang="ts">
  import type { AssistantChat } from './assistant-chat.svelte'
  import FoldVertical from '@lucide/svelte/icons/fold-vertical'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import AiUsagePill from '$lib/components/ai-usage-pill.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { Separator } from '$lib/components/ui/separator'
  import { m } from '$lib/paraglide/messages.js'
  import VoiceOutputToggle from './voice-output-toggle.svelte'

  /**
   * The chat's options behind one button of the composer (owner 2026-12-23: a clean input): reading
   * replies aloud with its speed and volume, today's AI spend, and Compact. They used to sit in a
   * second row under the input that broke apart on a phone. While it compacts, the button turns
   * into the wait, so nothing moves.
   */
  let { chat }: { chat: AssistantChat } = $props()

  let open = $state(false)

  function compact(): void {
    // Closed at once: the outcome shows in the transcript or under the composer.
    open = false
    void chat.compact()
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="secondary"
        size="icon"
        class="shrink-0"
        aria-label={chat.compacting ? m.assistant_compacting() : m.chat_options()}
        title={chat.compacting ? m.assistant_compacting() : m.chat_options()}
        data-testid="assistant-options"
      >
        {#if chat.compacting}
          <LoaderCircle class="animate-spin" aria-hidden="true" strokeWidth={1.75} />
        {:else}
          <SlidersHorizontal aria-hidden="true" strokeWidth={1.75} />
        {/if}
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content side="top" align="start" sideOffset={8} class="gap-3 p-4" data-testid="assistant-options-menu">
    <VoiceOutputToggle />
    {#if chat.usage}
      <Separator />
      <div class="flex items-center justify-between gap-3">
        <span class="type-body">{m.chat_options_usage()}</span>
        <AiUsagePill usage={chat.usage} testid="assistant-usage-footer" align="end" side="top" />
      </div>
    {/if}
    {#if chat.sessionId && chat.entries.length > 0}
      <Separator />
      <div class="flex flex-col items-start gap-2">
        <span class="type-small text-muted-foreground">{m.assistant_compact_hint()}</span>
        <Button
          variant="secondary"
          disabled={chat.busy || chat.compacting}
          onclick={compact}
          data-testid="assistant-compact"
        >
          <FoldVertical aria-hidden="true" strokeWidth={1.75} />
          {m.assistant_compact()}
        </Button>
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>
