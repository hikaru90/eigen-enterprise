<script lang="ts">
  import { onMount } from 'svelte'
  import { Switch } from '$lib/components/ui/switch'
  import { m } from '$lib/paraglide/messages.js'
  import { isVoiceEnabled, onVoiceEnabledChange, setVoiceEnabled } from '$lib/speech/tts'
  import VoicePlaybackControls from '$lib/speech/voice-playback-controls.svelte'

  /**
   * "Read replies aloud" in the chat's options (Contribute b34ce781: reading aloud is toggleable,
   * right where it reads; Contribute: "clarify what the speaker control is" — it says what it does
   * and its state in words, in its tooltip and to assistive tech). The same switch as "Voice
   * on/off" in the settings menu (`ee-voice`): both show the one setting. Off stops the current
   * reading at once. Under it the voice's speed and volume (owner proposal 74cbc486; the same
   * controls as the settings menu).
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

<div class="flex flex-col gap-3">
  <label class="flex cursor-pointer items-center justify-between gap-3 type-body text-foreground">
    {m.chat_voice_label()}
    <Switch
      checked={on}
      onCheckedChange={setOn}
      aria-label={m.chat_voice_label()}
      title={on ? m.chat_voice_on_title() : m.chat_voice_off_title()}
      data-testid="assistant-voice-toggle"
    />
  </label>
  <!-- The controls pad themselves for the settings menu; here they share the popover's edge. -->
  <div class="-mx-2">
    <VoicePlaybackControls />
  </div>
</div>
