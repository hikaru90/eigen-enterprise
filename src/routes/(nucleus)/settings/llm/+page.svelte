<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { ActionData, PageData } from './$types'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import StatusPill from '$lib/components/page/status-pill.svelte'
  import AiCredit from '$lib/components/settings/ai-credit.svelte'
  import AiMonthlyLimit from '$lib/components/settings/ai-monthly-limit.svelte'
  import AiReplyBudget from '$lib/components/settings/ai-reply-budget.svelte'
  import MemberAiCap from '$lib/components/settings/member-ai-cap.svelte'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import SpeechStatus from '$lib/components/settings/speech-status.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: { data: PageData; form: ActionData } = $props()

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

<SettingsHeader title={m.settings_section_llm()}>
  {#snippet description()}
    {m.settings_llm_intro()}
  {/snippet}
</SettingsHeader>

<div class="mt-8 space-y-8">
  <section class="space-y-3" data-testid="eigen-inference">
    <form
      method="post"
      action="?/setEigenInference"
      use:enhance
      class="flex items-start justify-between gap-4 rounded-lg border border-border p-4"
    >
      <input type="hidden" name="on" value={data.ai.useEigenInference ? 'false' : 'true'} />
      <div>
        <Heading level={3} id="eigen-inference-label">{m.settings_llm_use_eigen()}</Heading>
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
        class="relative mt-0.5 inline-flex h-[18px] w-8 shrink-0 flex-row items-center justify-start rounded-full p-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 {data
          .ai.useEigenInference
          ? 'bg-primary'
          : 'bg-foreground/20'}"
      >
        <span
          class="pointer-events-none block size-3.5 shrink-0 rounded-full bg-background transition-transform duration-150 {data
            .ai.useEigenInference
            ? 'translate-x-3.5 dark:bg-primary-foreground'
            : 'translate-x-0 dark:bg-foreground'}"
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
        <Heading level={3}>{m.settings_llm_models()}</Heading>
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
            <p class="type-label">{m.settings_llm_search()}</p>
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

  {#if data.ai.useEigenInference && data.aiCredit}
    <AiCredit credit={data.aiCredit} isOwner={data.isOwner} />
  {/if}

  {#if data.ai.useEigenInference && data.aiMonthlyLimit && data.aiMonthlyLimit.spentEur !== null}
    <AiMonthlyLimit limit={data.aiMonthlyLimit} spentEur={data.aiMonthlyLimit.spentEur} message={form?.limitMessage} />
  {/if}

  {#if data.aiReplyBudget}
    <AiReplyBudget budget={data.aiReplyBudget} message={form?.replyBudgetMessage} />
  {/if}

  <MemberAiCap usage={data.memberAiCap.usage} canManage={data.canManageAi} message={form?.capMessage} />

  <details class="group space-y-4" data-testid="advanced" open={!data.ai.useEigenInference}>
    <summary class="cursor-pointer text-sm font-semibold">{m.settings_llm_advanced()}</summary>

    {#if data.isOwner}
      <section class="mt-4 space-y-3" data-testid="llm-endpoint">
        <div class="flex items-start justify-between gap-4">
          <p class="text-sm text-muted-foreground">
            {m.settings_llm_endpoint_help()}
          </p>
          {#if data.endpoint.configured}
            <StatusPill
              label={data.endpoint.active ? m.settings_llm_active() : m.settings_llm_connected()}
              on={data.endpoint.active}
            />
          {/if}
        </div>

        <form
          method="post"
          action="?/saveLlmConfig"
          use:enhance={() => {
            return async ({ update }) => {
              await update({ reset: false })
            }
          }}
          class="space-y-4 rounded-lg border border-border p-4"
        >
          <div class="space-y-1.5">
            <Label for="endpoint-base-url">{m.settings_llm_endpoint_label()}</Label>
            <Input
              dictation={false}
              id="endpoint-base-url"
              type="url"
              name="baseUrl"
              value={data.endpoint.baseUrl}
              placeholder="https://api.opper.ai/v3/compat"
              class="font-mono"
              required
            />
          </div>
          <div class="space-y-1.5">
            <Label for="endpoint-api-key">{m.settings_llm_api_key()}</Label>
            <Input
              dictation={false}
              id="endpoint-api-key"
              type="password"
              name="apiKey"
              value={data.endpoint.apiKey}
              placeholder="sk-..."
              class="font-mono"
              required
            />
          </div>

          <div class="flex items-center gap-3">
            <Button type="submit" variant="outline">{m.settings_llm_save()}</Button>
            {#if form?.llmMessage}
              <p class="text-sm text-muted-foreground" role="status">{form.llmMessage}</p>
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
