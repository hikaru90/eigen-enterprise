<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import {
    DICTATION_MISSING_MESSAGE,
    type SpeechFeature,
    type SpeechModelStatus,
    type SpeechReadiness,
  } from '$lib/voice/dictation-readiness'

  /**
   * Settings → AI provider, "Speech": dictation and the assistant's voice run where every other
   * model runs (eigenInference or the company's endpoint). Shows whether dictation can work (and
   * what is missing), and whether the company's endpoint lists each speech model — a model it
   * does not list fails every call, so that is shown as an alert, and a failed check never reads as fine.
   */
  let {
    dictation,
    models,
    providerLabel,
  }: { dictation: SpeechReadiness; models: SpeechModelStatus[]; providerLabel: string | null } = $props()

  const FEATURE_LABEL: Record<SpeechFeature, () => string> = {
    dictation: () => m.settings_speech_feature_dictation(),
    voice: () => m.settings_speech_feature_voice(),
  }

  function providerLine(s: Extract<SpeechModelStatus, { endpoints: number }>): string {
    if (s.endpoints === 0) return m.settings_speech_no_providers()
    const list = s.providers.join(', ')
    return s.endpoints === 1
      ? m.settings_speech_providers_one({ count: s.endpoints, list })
      : m.settings_speech_providers_other({ count: s.endpoints, list })
  }
</script>

<section class="space-y-3" data-testid="speech-status">
  <div>
    <Heading level={3}>{m.settings_speech_title()}</Heading>
    <p class="mt-1 text-sm text-muted-foreground">
      {providerLabel ? m.settings_speech_intro({ provider: providerLabel }) : m.settings_speech_intro_endpoint()}
    </p>
  </div>

  <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border text-sm">
    <li class="flex items-start justify-between gap-3 px-4 py-3" data-testid="speech-dictation">
      <span class="font-medium text-foreground">{m.settings_speech_dictation()}</span>
      {#if dictation.ready}
        <span class="text-foreground/70">{m.settings_speech_ready()}</span>
      {:else}
        <span class="text-right text-destructive"
          >{DICTATION_MISSING_MESSAGE[dictation.missing]}</span
        >
      {/if}
    </li>
    {#each models as s (s.feature)}
      {@const dead = 'endpoints' in s && s.endpoints === 0}
      <li
        class="flex items-start justify-between gap-3 px-4 py-3"
        data-testid="speech-model-{s.feature}"
        role={dead ? 'alert' : undefined}
      >
        <span class="min-w-0">
          <span class="block font-medium text-foreground">{FEATURE_LABEL[s.feature]()}</span>
          <span class="block truncate font-mono text-xs text-muted-foreground">{s.model || m.settings_llm_model_none()}</span>
        </span>
        {#if 'error' in s}
          <ErrorNotice
            class="items-end text-right"
            error={m.settings_speech_check_failed({ error: s.error })}
            attempted={m.settings_speech_check_attempted({ model: s.model })}
          />
        {:else}
          <span class={['text-right', dead ? 'text-destructive' : 'text-foreground/70']}
            >{providerLine(s)}</span
          >
        {/if}
      </li>
    {/each}
  </ul>
</section>
