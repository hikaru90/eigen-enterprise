<script lang="ts">
  import { tick } from 'svelte'
  import { isSendKey } from '$lib/components/keys/enter-sends'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { appendVoiceTranscript } from '$lib/voice/transcribe-voice-clip'
  import VoiceDictation from '$lib/voice/voice-dictation.svelte'

  /** Editing one message in place: Enter saves, Esc cancels. Seeded once from the message body. */
  let { body, onsave, oncancel }: { body: string; onsave: (body: string) => void; oncancel: () => void } = $props()

  // svelte-ignore state_referenced_locally
  let draft = $state(body)
  let input = $state<HTMLTextAreaElement | null>(null)
  let voiceActive = $state(false)

  async function addTranscript(text: string) {
    draft = appendVoiceTranscript(draft, text)
    await tick()
    input?.focus()
    input?.setSelectionRange(draft.length, draft.length)
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      oncancel()
    } else if (isSendKey(e)) {
      e.preventDefault()
      onsave(draft)
    }
  }
</script>

<div class="mt-1 flex flex-col gap-1.5" data-testid="messages-edit">
  <!-- svelte-ignore a11y_autofocus -->
  <textarea
    bind:this={input}
    bind:value={draft}
    rows="2"
    autofocus
    class="field-sizing-content max-h-60 min-h-16 w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 -ring"
    aria-label={m.messages_edit_label()}
    data-testid="messages-edit-input"
    onkeydown={onKey}
  ></textarea>
  <div class="flex items-center gap-2">
    {#if !voiceActive}
      <Button size="sm" variant="outline" onclick={oncancel}>{m.messages_cancel()}</Button>
      <Button size="sm" onclick={() => onsave(draft)} data-testid="messages-edit-save">{m.messages_save()}</Button>
      <span class="text-xs text-muted-foreground">{m.messages_edit_hint()}</span>
    {/if}
    <VoiceDictation
      bind:active={voiceActive}
      class={voiceActive ? '' : 'ml-auto'}
      testid="messages-edit-voice"
      ontranscript={(text) => void addTranscript(text)}
    />
  </div>
</div>
