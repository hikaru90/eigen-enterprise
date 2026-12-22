<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { SearchField } from '$lib/components/ui/search-field'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import { invalidateAll } from '$app/navigation'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import ErrorNotice from '$lib/components/error-notice.svelte'

  let {
    byokUiEnabled = true,
    onconnected,
    embedded = false,
  }: {
    byokUiEnabled?: boolean
    onconnected?: () => void
    /** Embedded in the boot sequence's mind act: no own viewport/label — the
     *  sequence owns the chrome, this renders as a form inside it. */
    embedded?: boolean
  } = $props()

  type CatalogModel = { id: string; name: string }
  type CatalogProvider = {
    id: string
    name: string
    baseUrl: string
    envVar: string | null
    docUrl: string | null
    chatModels: CatalogModel[]
    embeddingModels: CatalogModel[]
  }

  type Step = 'provider' | 'credentials' | 'connected'
  type Phase = 'idle' | 'connecting'

  let step = $state<Step>('provider')
  let phase = $state<Phase>('idle')
  let error = $state<string | null>(null)

  let catalog = $state<CatalogProvider[]>([])
  let catalogError = $state<string | null>(null)
  let catalogLoading = $state(true)
  let providerSearch = $state('')
  let selectedProvider = $state<CatalogProvider | null>(null)
  let baseUrl = $state('')
  let apiKey = $state('')
  let modelChat = $state('')
  let modelEmbedding = $state('')

  let connectedSummary = $state<string | null>(null)

  const connecting = $derived(phase === 'connecting')
  const selectedEmbeddingsSupported = $derived(
    selectedProvider ? selectedProvider.embeddingModels.length > 0 : false,
  )
  const filteredCatalog = $derived.by(() => {
    const query = providerSearch.trim().toLowerCase()
    if (!query) return catalog
    return catalog.filter(
      (p) => p.name.toLowerCase().includes(query) || p.id.toLowerCase().includes(query),
    )
  })
  onMount(() => {
    if (byokUiEnabled) void loadCatalog()
  })

  async function loadCatalog(): Promise<void> {
    catalogLoading = true
    catalogError = null
    try {
      const res = await fetch('/api/onboarding/catalog')
      const body = (await res.json().catch(() => null)) as {
        providers?: CatalogProvider[]
        error?: string
      } | null
      if (!res.ok || !body?.providers) {
        throw new Error(body?.error ?? m.welcome_provider_catalog_failed({ status: res.status }))
      }
      catalog = body.providers
    } catch (e) {
      catalogError = e instanceof Error ? e.message : String(e)
    } finally {
      catalogLoading = false
    }
  }

  function chooseApiKeyProvider(entry: CatalogProvider): void {
    error = null
    selectedProvider = entry
    baseUrl = entry.baseUrl || ''
    // No implicit model defaults — the user picks explicitly.
    modelChat = ''
    modelEmbedding = ''
    step = 'credentials'
  }

  async function callOnboardingApi(path: string, body: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => null)) as { error?: string } | null
    if (!res.ok) {
      throw new Error(json?.error ?? m.welcome_provider_request_failed({ status: res.status }))
    }
    return json
  }

  async function connect(): Promise<void> {
    if (connecting || step === 'connected' || !selectedProvider) return
    error = null
    phase = 'connecting'
    const input = {
      provider: selectedProvider.id,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      modelChat: modelChat.trim(),
      modelEmbedding: modelEmbedding.trim(),
    }
    try {
      // Guided means proven: one real 1-token gateway call before anything is saved.
      const test = (await callOnboardingApi('/api/onboarding/test-provider', input)) as {
        ok: boolean
        model?: string
        latencyMs?: number
        error?: string
      }
      if (!test.ok) {
        error = test.error ?? m.welcome_provider_no_response()
        phase = 'idle'
        return
      }
      await callOnboardingApi('/api/onboarding/provider', input)
      connectedSummary = `${selectedProvider.name} · ${test.model} · ${test.latencyMs}ms`
      phase = 'idle'
      step = 'connected'
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      phase = 'idle'
    }
  }

  function back(): void {
    error = null
    step = 'provider'
  }
</script>

<div
  class={embedded
    ? 'flex w-full flex-col items-center justify-center'
    : 'flex min-h-dvh flex-col items-center justify-center px-4'}
>
  <div class={embedded ? 'w-full' : 'w-full max-w-md'}>
    {#if !embedded}
      <p class="text-center text-sm font-semibold tracking-tight text-muted-foreground">
        eigenEnterprise
      </p>
    {/if}

    <Heading level={1} class={embedded ? 'justify-center text-center text-balance' : 'mt-8 justify-center text-center text-balance'}>
      {m.welcome_provider_title()}
    </Heading>
    <p class="text-muted-foreground mt-2 text-center type-body">
      {m.welcome_provider_intro()}
    </p>

    {#if !byokUiEnabled}
      <div class="mt-8 border border-primary/15 p-4">
        <p class="text-sm leading-relaxed">
          {m.welcome_provider_managed()}
        </p>
      </div>
    {:else if step === 'connected'}
      <div class="mt-8 border-2 border-primary p-4">
        <p class="text-sm font-medium">{m.welcome_provider_connected()}</p>
        {#if connectedSummary}
          <p class="text-muted-foreground mt-1 text-xs">{connectedSummary}</p>
        {/if}
        <Button
          class="mt-4 w-full"
          onclick={() => {
            onconnected?.()
            void invalidateAll()
          }}
        >
          {m.welcome_provider_enter()} →
        </Button>
      </div>
    {:else if step === 'provider'}
      {#if catalogLoading}
        <p class="text-muted-foreground mt-6 flex items-center gap-2 text-xs">
          <LoaderCircle class="size-3 animate-spin" strokeWidth={1.75} />
          {m.welcome_provider_loading()}
        </p>
      {:else if catalogError}
        <div class="mt-6">
          <ErrorNotice
            class="text-xs leading-relaxed"
            error={catalogError}
            attempted="Loading the AI provider list (GET /api/onboarding/catalog)"
          />
          <Button
            variant="outline"
            class="mt-3"
            onclick={() => void loadCatalog()}
          >
            {m.welcome_provider_retry()}
          </Button>
        </div>
      {:else}
        <div class="mt-6">
          <SearchField
            placeholder={m.welcome_provider_search()}
            aria-label={m.welcome_provider_search()}
            bind:value={providerSearch}
          />
          <div class="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
            {#each filteredCatalog as entry (entry.id)}
              <button
                type="button"
                class="w-full border border-primary/15 px-4 py-3 text-left transition-colors hover:border-primary"
                onclick={() => chooseApiKeyProvider(entry)}
              >
                <span class="block text-sm font-medium">{entry.name}</span>
                <span class="text-muted-foreground mt-0.5 block text-xs">
                  {m.welcome_provider_chat_models({ count: entry.chatModels.length })}{entry
                    .embeddingModels.length
                    ? ` · ${m.welcome_provider_embedding_models({ count: entry.embeddingModels.length })}`
                    : ''}
                </span>
              </button>
            {:else}
              <p class="text-muted-foreground text-xs">{m.welcome_provider_no_match()}</p>
            {/each}
          </div>
          {#if error}
            <ErrorNotice
              class="mt-3 text-xs leading-relaxed"
              {error}
              attempted="Choosing an AI provider during onboarding"
            />
          {/if}
        </div>
      {/if}
    {:else if step === 'credentials' && selectedProvider}
      <div class="mt-8 space-y-3">
        <p class="text-muted-foreground text-xs">
          {selectedProvider.name}
          · {modelChat.trim() || m.welcome_provider_no_model()}
          {#if selectedProvider.envVar}
            · {m.welcome_provider_env({ name: selectedProvider.envVar })}
          {/if}
        </p>
        <div>
          <label
            for="provider-base-url"
            class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
          >
            {m.welcome_provider_base_url()}
          </label>
          <input
            id="provider-base-url"
            type="url"
            required
            bind:value={baseUrl}
            class="focus:border-primary mt-1 h-10 w-full border border-primary/20 bg-card px-3 text-sm outline-none"
          />
        </div>
        <div>
          <label
            for="provider-api-key"
            class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
          >
            {m.welcome_provider_api_key()}
          </label>
          <input
            id="provider-api-key"
            type="password"
            required
            autocomplete="off"
            bind:value={apiKey}
            class="focus:border-primary mt-1 h-10 w-full border border-primary/20 bg-card px-3 text-sm outline-none"
          />
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              for="provider-model-chat"
              class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
            >
              {m.welcome_provider_chat_model()}
            </label>
            <input
              id="provider-model-chat"
              required
              list="provider-chat-model-options"
              bind:value={modelChat}
              placeholder={m.welcome_provider_model_placeholder()}
              class="focus:border-primary mt-1 h-10 w-full border border-primary/20 bg-card px-3 text-sm outline-none"
            />
            <datalist id="provider-chat-model-options">
              {#each selectedProvider.chatModels as model (model.id)}
                <option value={model.id}>{model.name}</option>
              {/each}
            </datalist>
          </div>
          {#if selectedEmbeddingsSupported}
            <div>
              <label
                for="provider-model-embedding"
                class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
              >
                {m.welcome_provider_embedding_model()}
              </label>
              <input
                id="provider-model-embedding"
                required
                list="provider-embedding-model-options"
                bind:value={modelEmbedding}
                placeholder={m.welcome_provider_model_placeholder()}
                class="focus:border-primary mt-1 h-10 w-full border border-primary/20 bg-card px-3 text-sm outline-none"
              />
              <datalist id="provider-embedding-model-options">
                {#each selectedProvider.embeddingModels as model (model.id)}
                  <option value={model.id}>{model.name}</option>
                {/each}
              </datalist>
            </div>
          {:else}
            <p class="text-muted-foreground text-xs leading-relaxed">
              {m.welcome_provider_no_embeddings()}
            </p>
          {/if}
        </div>
        {#if error}
          <ErrorNotice
            class="text-xs leading-relaxed"
            {error}
            attempted="Connecting the AI provider with its API key and testing it during onboarding"
          />
        {/if}
        <Button
          onclick={() => void connect()}
          disabled={connecting}
          class="w-full"
        >
          {#if connecting}
            <LoaderCircle class="size-4 animate-spin" strokeWidth={1.75} />
            <span class="ml-2">{m.welcome_provider_connecting()}</span>
          {:else}
            {m.welcome_provider_connect()}
          {/if}
        </Button>
        <p class="text-muted-foreground text-center text-xs leading-relaxed">
          {m.welcome_provider_verified_hint()}
        </p>
      </div>
    {/if}

    {#if step === 'credentials' && byokUiEnabled}
      <div class="mt-6 text-center">
        <Button
          variant="link"
          size="xs"
          class="h-auto px-0 text-muted-foreground underline underline-offset-2 hover:text-foreground"
          onclick={back}
        >
          ← {m.welcome_back()}
        </Button>
      </div>
    {/if}
  </div>
</div>
