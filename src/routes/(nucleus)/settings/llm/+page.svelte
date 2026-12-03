<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { ActionData, PageData } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import StatusPill from '$lib/components/page/status-pill.svelte'
  import MemberAiCap from '$lib/components/settings/member-ai-cap.svelte'
  import SpeechStatus from '$lib/components/settings/speech-status.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: { data: PageData; form: ActionData } = $props()

  const providers = [
    { id: 'openrouter' as const, label: 'OpenRouter' },
    { id: 'eurouter' as const, label: 'EUrouter' },
  ]

  const SLOT_LABEL: Record<string, { label: () => string; hint: () => string }> = {
    chat: { label: () => m.settings_llm_slot_chat(), hint: () => m.settings_llm_slot_chat_hint() },
    stt: { label: () => m.settings_llm_slot_stt(), hint: () => m.settings_llm_slot_stt_hint() },
    tts: { label: () => m.settings_llm_slot_tts(), hint: () => m.settings_llm_slot_tts_hint() },
    decision: {
      label: () => m.settings_llm_slot_decision(),
      hint: () => m.settings_llm_slot_decision_hint(),
    },
  }

  const eigenInferenceMissing = $derived(
    data.ai.useEigenInference && !data.ai.eigenInferenceAvailable,
  )

  /** A dropdown saves as soon as a model is picked: the change submits its own form. */
  function submitOnChange(event: Event & { currentTarget: HTMLSelectElement }) {
    event.currentTarget.form?.requestSubmit()
  }
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_llm(), m.settings_title())}</title>
</svelte:head>

<h2 class="text-base font-semibold tracking-tight">{m.settings_section_llm()}</h2>
<p class="mt-1 text-sm text-muted-foreground">
  {m.settings_llm_intro()}
</p>

<div class="mt-8 max-w-2xl space-y-8">
  <section class="space-y-3" data-testid="eigen-inference">
    <form
      method="post"
      action="?/setEigenInference"
      use:enhance
      class="flex items-start justify-between gap-4 rounded-lg border border-border p-4"
    >
      <input type="hidden" name="on" value={data.ai.useEigenInference ? 'false' : 'true'} />
      <div>
        <h3 class="text-sm font-semibold" id="eigen-inference-label">{m.settings_llm_use_eigen()}</h3>
        <p class="mt-1 text-sm text-muted-foreground">
          {#if data.ai.useEigenInference}
            {m.settings_llm_eigen_on()}
          {:else}
            {m.settings_llm_eigen_off()}
          {/if}
        </p>
      </div>
      <button
        type="submit"
        role="switch"
        aria-checked={data.ai.useEigenInference}
        aria-labelledby="eigen-inference-label"
        disabled={!data.canManageAi}
        class="relative mt-0.5 inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border border-transparent transition-colors outline-none focus-visible:ring-2 -ring disabled:cursor-not-allowed disabled:opacity-50 {data
          .ai.useEigenInference
          ? 'bg-primary'
          : 'bg-input'}"
      >
        <span
          class="pointer-events-none block size-4 rounded-full bg-background transition-transform {data
            .ai.useEigenInference
            ? 'translate-x-[14px]'
            : 'translate-x-0'}"
        ></span>
      </button>
    </form>
    {#if eigenInferenceMissing}
      <ErrorNotice
        testid="eigen-inference-missing"
        error={m.settings_llm_eigen_missing()}
        attempted={m.settings_llm_eigen_missing_attempted()}
      />
    {/if}
    {#if form?.aiMessage}
      <p class="text-sm text-muted-foreground" role="status">{form.aiMessage}</p>
    {/if}
  </section>

  <!-- eigenInference runs on the models we choose; picking them is for the company's own key. -->
  {#if !data.ai.useEigenInference}
    <section class="space-y-3" data-testid="model-slots">
      <div>
        <h3 class="text-sm font-semibold">{m.settings_llm_models()}</h3>
        <p class="mt-1 text-sm text-muted-foreground">
          {m.settings_llm_models_help()}
          {#if !data.canManageAi}{m.settings_llm_models_owners()}{/if}
        </p>
      </div>

      <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {#each data.ai.slots as slot (slot.slot)}
          {@const meta = SLOT_LABEL[slot.slot]}
          {@const current = slot.options.find((o) => o.id === slot.model)}
          <li class="px-4 py-3">
            <form
              method="post"
              action="?/setSlot"
              use:enhance
              class="grid gap-1.5 sm:grid-cols-[12rem_1fr] sm:items-center"
            >
              <input type="hidden" name="slot" value={slot.slot} />
              <div>
                <Label for="slot-{slot.slot}">{meta?.label() ?? slot.slot}</Label>
                <p class="text-xs text-muted-foreground">{meta?.hint()}</p>
              </div>
              <div class="space-y-1">
                <select
                  id="slot-{slot.slot}"
                  name="model"
                  value={slot.model}
                  disabled={!data.canManageAi}
                  onchange={submitOnChange}
                  class="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 -ring disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {#if !slot.available}
                    <option value={slot.model} disabled>{m.settings_llm_not_available({ model: slot.model })}</option>
                  {/if}
                  {#each slot.options as option (option.id)}
                    <option value={option.id}
                      >{option.recommended ? m.settings_llm_recommended({ model: option.id }) : option.id}</option
                    >
                  {/each}
                </select>
                {#if !slot.available}
                  <ErrorNotice
                    testid="slot-unavailable-{slot.slot}"
                    error={data.canManageAi
                      ? m.settings_llm_slot_unavailable_manage({ model: slot.model, provider: data.ai.providerLabel })
                      : m.settings_llm_slot_unavailable_member({ model: slot.model, provider: data.ai.providerLabel })}
                    attempted={m.settings_llm_slot_attempted({ role: meta?.label() ?? slot.slot, model: slot.model })}
                  />
                {:else if current}
                  <p class="text-xs text-muted-foreground">{current.note}</p>
                {/if}
              </div>
            </form>
          </li>
        {/each}
        <li
          class="grid gap-1.5 px-4 py-3 sm:grid-cols-[12rem_1fr] sm:items-center"
          data-testid="embedding-slot"
        >
          <div>
            <p class="text-sm font-medium leading-none">{m.settings_llm_search()}</p>
            <p class="text-xs text-muted-foreground">{m.settings_llm_search_hint()}</p>
          </div>
          <div class="space-y-1">
            <p class="font-mono text-sm">{data.ai.embeddingModel ?? m.settings_llm_set_on_first_use()}</p>
            <p class="text-xs text-muted-foreground">
              {m.settings_llm_embedding_fixed()}
            </p>
          </div>
        </li>
      </ul>
      {#if form?.slotMessage}
        <p class="text-sm text-muted-foreground" role="status">{form.slotMessage}</p>
      {/if}
    </section>
  {/if}

  <SpeechStatus
    dictation={data.speech.dictation}
    models={data.speech.models}
    providerLabel={data.speech.providerLabel}
  />

  <MemberAiCap usage={data.memberAiCap.usage} canManage={data.canManageAi} message={form?.capMessage} />

  <details class="group space-y-4" data-testid="advanced" open={!data.ai.useEigenInference}>
    <summary class="cursor-pointer text-sm font-semibold">{m.settings_llm_advanced()}</summary>

    {#if data.isOwner}
      <section class="mt-4 space-y-3" data-testid="llm-providers">
        <p class="text-sm text-muted-foreground">
          {m.settings_llm_providers_help()}
        </p>

        <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {#each providers as item (item.id)}
            {@const configured = data.providers[item.id].configured}
            {@const isActive = data.activeProvider === item.id}
            <li>
              <a
                href={resolve(`/settings/llm/byok/${item.id}`)}
                class="flex items-center justify-between gap-3 px-4 py-3 text-sm outline-none hover:bg-foreground/[0.03] focus-visible:ring-2 -ring"
              >
                <span class="font-medium text-foreground">{item.label}</span>
                {#if configured}
                  <StatusPill label={isActive ? m.settings_llm_active() : m.settings_llm_connected()} on={isActive} />
                {:else}
                  <span class="text-muted-foreground">{m.settings_llm_set_up()}</span>
                {/if}
              </a>
            </li>
          {/each}
        </ul>
        {#if form?.llmMessage}
          <p class="text-sm text-muted-foreground">{form.llmMessage}</p>
        {/if}
      </section>

      <section class="space-y-3" data-testid="eurouter-rules">
        <div>
          <h3 class="text-sm font-semibold">{m.settings_llm_eurouter_rules()}</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            {m.settings_llm_eurouter_help()}
          </p>
        </div>

        <form
          method="post"
          action="?/saveModelConfig"
          use:enhance={() => {
            return async ({ update }) => {
              await update()
            }
          }}
          class="space-y-4 rounded-lg border border-border p-4"
        >
          <input type="hidden" name="provider" value="eurouter" />
          <div class="space-y-1.5">
            <Label for="ruleChat">{m.settings_llm_rule_chat()}</Label>
            <Input
              dictation={false}
              id="ruleChat"
              type="text"
              name="ruleChat"
              value={data.providers?.eurouter?.ruleChat ?? ''}
              placeholder={m.settings_llm_rule_placeholder()}
              class="font-mono"
            />
          </div>
          <div class="space-y-1.5">
            <Label for="ruleEmbedding">{m.settings_llm_rule_search()}</Label>
            <Input
              dictation={false}
              id="ruleEmbedding"
              type="text"
              name="ruleEmbedding"
              value={data.providers?.eurouter?.ruleEmbedding ?? ''}
              placeholder={m.settings_llm_rule_placeholder()}
              class="font-mono"
            />
          </div>

          <div class="flex items-center gap-3">
            <Button type="submit" variant="outline" size="sm">{m.settings_llm_save_rules()}</Button>
            {#if form?.modelMessage}
              <p class="text-sm text-muted-foreground">{form.modelMessage}</p>
            {/if}
          </div>
        </form>
      </section>
    {:else}
      <p class="mt-4 text-sm text-muted-foreground" data-testid="advanced-owner-only">
        {m.settings_llm_owner_only()}
      </p>
    {/if}
  </details>
</div>
