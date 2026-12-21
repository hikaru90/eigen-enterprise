<script lang="ts">
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import { onMount } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { Switch } from '$lib/components/ui/switch'
  import { m } from '$lib/paraglide/messages.js'
  import { isVoiceEnabled, onVoiceEnabledChange, setVoiceEnabled } from '$lib/speech/tts'
  import VoicePlaybackControls from '$lib/speech/voice-playback-controls.svelte'

  /**
   * "Read replies aloud" under the assistant's composer (Contribute b34ce781: reading aloud is
   * toggleable, right where it reads; Contribute: "clarify what the speaker control is" — it
   * says what it does and its state in words, in its tooltip and to assistive tech). The same
   * switch as "Voice on/off" in the settings menu (`ee-voice`): both show the one setting. Off
   * stops the current reading at once. Beside it, a small popover holds the voice's speed and
   * volume (owner proposal 74cbc486; the same controls as the settings menu).
   */
  let on = $state(true)

  onMount(() => {
    on = isVoiceEnabled()
    return onVoiceEnabledChange((enabled) => (on = enabled))
  })

  // A real switch (owner 2026-12-20: "I want it to be like a toggle"): the label says what it does,
  // the switch shows the state; its tooltip still says both in words.
  function setOn(next: boolean): void {
    setVoiceEnabled(next)
  }
</script>

<span class="inline-flex min-w-0 flex-row items-center gap-1">
  <label class="inline-flex min-w-0 cursor-pointer flex-row items-center gap-2 pl-1 text-xs leading-tight text-foreground">
    <Switch
      checked={on}
      onCheckedChange={setOn}
      aria-label={m.chat_voice_label()}
      title={on ? m.chat_voice_on_title() : m.chat_voice_off_title()}
      data-testid="assistant-voice-toggle"
    />
    {m.chat_voice_label()}
  </label>
  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-xs"
          class="text-muted-foreground"
          aria-label={m.chat_voice_playback()}
          title={m.chat_voice_playback()}
          data-testid="assistant-voice-playback"
        >
          <SlidersHorizontal class="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content side="top" align="start" sideOffset={6} class="w-56 gap-1 p-3">
      <VoicePlaybackControls />
    </Popover.Content>
  </Popover.Root>
</span>
