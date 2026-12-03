<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import { invalidateAll } from '$app/navigation'
  import { m } from '$lib/paraglide/messages.js'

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

  type Method = 'subscription' | 'api-key'
  type Step = 'method' | 'provider' | 'models' | 'credentials' | 'connected'
  type Phase = 'idle' | 'connecting'

  let step = $state<Step>('method')
  let method = $state<Method>('api-key')
  let phase = $state<Phase>('idle')
  let error = $state<string | null>(null)

  // Catalog (API-key path)
  let catalog = $state<CatalogProvider[]>([])
  let catalogError = $state<string | null>(null)
  let catalogLoading = $state(false)
  let providerSearch = $state('')
  let selectedProvider = $state<CatalogProvider | null>(null)
  let baseUrl = $state('')
  let apiKey = $state('')
  let ruleChat = $state('')
  let ruleEmbedding = $state('')
  let modelChat = $state('')
  let modelEmbedding = $state('')

  // Sign-in state (model step + device/paste cards): the Copilot subscription, and the
  // OpenRouter sign-in that creates an API key (offered on the API-key path).
  type SubscriptionFlow = 'github_copilot' | 'openrouter-signin'
  let subscriptionFlow = $state<SubscriptionFlow | null>(null)
  let subChatModels = $state<CatalogModel[]>([])
  let subEmbeddingModels = $state<CatalogModel[]>([])
  let subModelsLoading = $state(false)
  let subModelsError = $state<string | null>(null)
  let chosenChatModel = $state('')
  let chosenEmbeddingModel = $state('')
  let deviceCode = $state<string | null>(null) // copilot device_code
  let deviceFlow = $state<'github_copilot' | null>(null)
  let userCode = $state<string | null>(null)
  let verificationUri = $state<string | null>(null)
  let pollTimer: ReturnType<typeof setInterval> | null = null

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
    return () => {
      if (pollTimer) clearInterval(pollTimer)
    }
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

  function chooseMethod(next: Method): void {
    error = null
    method = next
    step = 'provider'
    if (next === 'api-key' && catalog.length === 0 && !catalogError) {
      void loadCatalog()
    }
  }

  function chooseApiKeyProvider(entry: CatalogProvider): void {
    error = null
    selectedProvider = entry
    baseUrl = entry.baseUrl || ''
    ruleChat = ''
    ruleEmbedding = ''
    // No implicit model defaults — the user picks explicitly.
    modelChat = ''
    modelEmbedding = ''
    step = 'credentials'
  }

  function chooseSubscription(flow: SubscriptionFlow): void {
    error = null
    selectedProvider = null
    subscriptionFlow = flow
    chosenChatModel = ''
    chosenEmbeddingModel = ''
    deviceCode = null
    userCode = null
    verificationUri = null
    step = 'models'
    void loadSubscriptionModels(flow)
  }

  /** Flow id → models.dev catalog id. */
  const CATALOG_ID: Record<SubscriptionFlow, string> = {
    github_copilot: 'github-copilot',
    'openrouter-signin': 'openrouter',
  }

  async function loadSubscriptionModels(flow: SubscriptionFlow): Promise<void> {
    const catalogId = CATALOG_ID[flow]
    subModelsLoading = true
    subModelsError = null
    subChatModels = []
    subEmbeddingModels = []
    try {
      const res = await fetch(`/api/onboarding/catalog/models?provider=${catalogId}`)
      const body = (await res.json().catch(() => null)) as {
        chatModels?: CatalogModel[]
        embeddingModels?: CatalogModel[]
        error?: string
      } | null
      if (!res.ok || !body?.chatModels) {
        throw new Error(body?.error ?? m.welcome_provider_models_failed({ status: res.status }))
      }
      subChatModels = body.chatModels
      subEmbeddingModels = body.embeddingModels ?? []
    } catch (e) {
      subModelsError = e instanceof Error ? e.message : String(e)
    } finally {
      subModelsLoading = false
    }
  }

  function confirmModels(): void {
    if (!chosenChatModel.trim()) {
      error = m.welcome_provider_pick_chat_model()
      return
    }
    if (subscriptionFlow === 'openrouter-signin') {
      // OpenRouter completes via its redirect callback — the choices travel in the
      // PKCE cookie (authorize → callback).
      error = null
      phase = 'connecting'
      void (async () => {
        try {
          const res = await fetch('/api/onboarding/openrouter/authorize', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              modelChat: chosenChatModel.trim(),
              modelEmbedding: chosenEmbeddingModel.trim(),
            }),
          })
          const body = (await res.json().catch(() => null)) as {
            url?: string
            error?: string
          } | null
          if (!res.ok || !body?.url) {
            throw new Error(body?.error ?? m.welcome_provider_signin_failed({ status: res.status }))
          }
          window.location.href = body.url
        } catch (e) {
          error = e instanceof Error ? e.message : String(e)
          phase = 'idle'
        }
      })()
      return
    }
    error = null
    step = 'credentials'
    if (subscriptionFlow === 'github_copilot') {
      deviceFlow = 'github_copilot'
      void startCopilot()
    }
  }

  async function startCopilot(): Promise<void> {
    phase = 'connecting'
    try {
      const res = await fetch('/api/onboarding/copilot/start', { method: 'POST' })
      const body = (await res.json().catch(() => null)) as {
        deviceCode?: string
        userCode?: string
        verificationUri?: string
        intervalSeconds?: number
        error?: string
      } | null
      if (!res.ok || !body?.deviceCode || !body.userCode || !body.verificationUri) {
        throw new Error(body?.error ?? m.welcome_provider_signin_failed({ status: res.status }))
      }
      deviceCode = body.deviceCode
      userCode = body.userCode
      verificationUri = body.verificationUri
      const intervalMs = Math.max((body.intervalSeconds ?? 5) * 1000, 1000)
      pollTimer = setInterval(() => void pollCopilot(), intervalMs)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      phase = 'idle'
    }
  }

  async function pollCopilot(): Promise<void> {
    if (!deviceCode || pollTimer === null) return
    try {
      const res = await fetch('/api/onboarding/copilot/poll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceCode, modelChat: chosenChatModel.trim() }),
      })
      const body = (await res.json().catch(() => null)) as {
        status?: string
        error?: string
        models?: string[]
        baseUrl?: string
      } | null
      if (body?.status === 'pending') return
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
      if (body?.status === 'connected') {
        connectedSummary = `GitHub Copilot · ${chosenChatModel.trim()}`
        phase = 'idle'
        step = 'connected'
        return
      }
      error = body?.error ?? m.welcome_provider_copilot_failed()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
    }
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
      ruleChat: ruleChat.trim(),
      ruleEmbedding: ruleEmbedding.trim(),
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
    if (step === 'models') step = 'provider'
    else if (step === 'credentials') {
      if (subscriptionFlow) step = 'models'
      else step = 'provider'
    } else if (step === 'provider') step = 'method'
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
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

    <h1
      class={embedded
        ? 'text-center text-xl font-medium tracking-tight text-balance'
        : 'mt-8 text-center text-xl font-medium tracking-tight text-balance'}
    >
      {m.welcome_provider_title()}
    </h1>
    <p class="text-muted-foreground mt-2 text-center text-sm leading-relaxed">
      {m.welcome_provider_intro()}
    </p>

    {#if !byokUiEnabled}
      <div class="mt-8 border border-black/15 p-4">
        <p class="text-sm leading-relaxed">
          {m.welcome_provider_managed()}
        </p>
      </div>
    {:else if step === 'connected'}
      <div class="mt-8 border-2 border-black p-4">
        <p class="text-sm font-medium">{m.welcome_provider_connected()}</p>
        {#if connectedSummary}
          <p class="text-muted-foreground mt-1 text-xs">{connectedSummary}</p>
        {/if}
        <button
          type="button"
          class="mt-4 h-11 w-full bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90"
          onclick={() => {
            onconnected?.()
            void invalidateAll()
          }}
        >
          {m.welcome_provider_enter()} →
        </button>
      </div>
    {:else if step === 'method'}
      <div class="mt-8 grid grid-cols-1 gap-3">
        <button
          type="button"
          class="border-2 px-4 py-4 text-left transition-colors hover:border-black"
          onclick={() => chooseMethod('subscription')}
        >
          <span class="block text-sm font-medium">{m.welcome_provider_use_subscription()}</span>
          <span class="text-muted-foreground mt-0.5 block text-xs">
            {m.welcome_provider_use_subscription_hint()}
          </span>
        </button>
        <button
          type="button"
          class="border-2 px-4 py-4 text-left transition-colors hover:border-black"
          onclick={() => chooseMethod('api-key')}
        >
          <span class="block text-sm font-medium">{m.welcome_provider_use_api_key()}</span>
          <span class="text-muted-foreground mt-0.5 block text-xs">
            {m.welcome_provider_use_api_key_hint()}
          </span>
        </button>
      </div>
    {:else if step === 'provider'}
      {#if method === 'subscription'}
        <div class="mt-8 space-y-3">
          <button
            type="button"
            class="border-2 px-4 py-4 text-left transition-colors hover:border-black"
            onclick={() => chooseSubscription('github_copilot')}
          >
            <span class="block text-sm font-medium">GitHub Copilot</span>
            <span class="text-muted-foreground mt-0.5 block text-xs">
              {m.welcome_provider_copilot_hint()}
            </span>
          </button>
          {#if error}
            <ErrorNotice
              class="text-xs leading-relaxed"
              {error}
              attempted="Starting sign-in with an AI provider (OpenRouter or GitHub Copilot) during onboarding"
            />
          {/if}
        </div>
      {:else}
        <!-- OpenRouter is pay-per-use with an API key, not a subscription: its sign-in
             (OAuth that creates a key) lives on the API-key path. -->
        <button
          type="button"
          class="mt-8 w-full border-2 px-4 py-4 text-left transition-colors hover:border-black"
          onclick={() => chooseSubscription('openrouter-signin')}
        >
          <span class="block text-sm font-medium">{m.welcome_provider_openrouter_signin()}</span>
          <span class="text-muted-foreground mt-0.5 block text-xs">
            {m.welcome_provider_openrouter_signin_hint()}
          </span>
        </button>
        {#if catalogLoading}
          <p class="text-muted-foreground mt-6 flex items-center gap-2 text-xs">
            <LoaderCircle class="size-3.5 animate-spin" strokeWidth={1.75} />
            {m.welcome_provider_loading()}
          </p>
        {:else if catalogError}
          <div class="mt-6">
            <ErrorNotice
              class="text-xs leading-relaxed"
              error={catalogError}
              attempted="Loading the AI provider list (GET /api/onboarding/catalog)"
            />
            <button
              type="button"
              class="mt-3 h-9 border-2 border-black px-4 text-xs font-medium"
              onclick={() => void loadCatalog()}
            >
              {m.welcome_provider_retry()}
            </button>
          </div>
        {:else}
          <div class="mt-6">
            <input
              type="search"
              placeholder={m.welcome_provider_search()}
              bind:value={providerSearch}
              class="focus:border-black h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
            />
            <div class="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
              {#each filteredCatalog as entry (entry.id)}
                <button
                  type="button"
                  class="w-full border border-black/15 px-4 py-3 text-left transition-colors hover:border-black"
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
      {/if}
    {:else if step === 'models'}
      <div class="mt-8 space-y-3">
        <p class="text-muted-foreground text-xs leading-relaxed">
          {m.welcome_provider_pick_model_hint()}
        </p>
        {#if subModelsLoading}
          <p class="text-muted-foreground flex items-center gap-2 text-xs">
            <LoaderCircle class="size-3.5 animate-spin" strokeWidth={1.75} />
            {m.welcome_provider_loading_models()}
          </p>
        {:else if subModelsError}
          <ErrorNotice
            class="text-xs leading-relaxed"
            error={subModelsError}
            attempted="Loading the provider's models (GET /api/onboarding/catalog/models)"
          />
          <button
            type="button"
            class="h-9 border-2 border-black px-4 text-xs font-medium"
            onclick={() => void loadSubscriptionModels(subscriptionFlow!)}
          >
            {m.welcome_provider_retry()}
          </button>
        {:else}
          <div>
            <label
              for="sub-chat-model"
              class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
            >
              {m.welcome_provider_chat_model()}
            </label>
            <input
              id="sub-chat-model"
              required
              list="sub-chat-model-options"
              bind:value={chosenChatModel}
              placeholder={m.welcome_provider_model_placeholder()}
              class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
            />
            <datalist id="sub-chat-model-options">
              {#each subChatModels as model (model.id)}
                <option value={model.id}>{model.name}</option>
              {/each}
            </datalist>
          </div>
          {#if subEmbeddingModels.length > 0}
            <div>
              <label
                for="sub-embedding-model"
                class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
              >
                {m.welcome_provider_embedding_model()}
              </label>
              <input
                id="sub-embedding-model"
                list="sub-embedding-model-options"
                bind:value={chosenEmbeddingModel}
                placeholder={m.welcome_provider_model_placeholder()}
                class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
              />
              <datalist id="sub-embedding-model-options">
                {#each subEmbeddingModels as model (model.id)}
                  <option value={model.id}>{model.name}</option>
                {/each}
              </datalist>
              <p class="text-muted-foreground mt-1 text-xs">{m.welcome_provider_embedding_needed()}</p>
            </div>
          {:else}
            <p class="text-muted-foreground text-xs leading-relaxed">
              {m.welcome_provider_no_embeddings()}
            </p>
          {/if}
          <button
            type="button"
            disabled={!chosenChatModel.trim()}
            onclick={confirmModels}
            class="h-11 w-full bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {m.member_welcome_continue()}
          </button>
          {#if error}
            <ErrorNotice
              class="text-xs leading-relaxed"
              {error}
              attempted="Choosing the chat model during onboarding"
            />
          {/if}
          {#if connecting && subscriptionFlow === 'openrouter-signin'}
            <p class="text-muted-foreground flex items-center gap-2 text-xs">
              <LoaderCircle class="size-3.5 animate-spin" strokeWidth={1.75} />
              {m.welcome_provider_redirecting()}
            </p>
          {/if}
        {/if}
      </div>
    {:else if step === 'credentials' && selectedProvider}
      <div class="mt-8 space-y-3">
        <p class="text-muted-foreground text-xs">
          {selectedProvider.name}
          · {chosenChatModel.trim() || m.welcome_provider_no_model()}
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
            class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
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
            class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
          />
        </div>
        {#if selectedProvider.id === 'eurouter'}
          <div>
            <label
              for="provider-rule-chat"
              class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
            >
              {m.welcome_provider_rule_chat()}
            </label>
            <input
              id="provider-rule-chat"
              required
              bind:value={ruleChat}
              placeholder={m.welcome_provider_rule_placeholder()}
              class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label
              for="provider-rule-embedding"
              class="text-muted-foreground block text-xs font-medium tracking-wider uppercase"
            >
              {m.welcome_provider_rule_embedding()}
            </label>
            <input
              id="provider-rule-embedding"
              required
              bind:value={ruleEmbedding}
              placeholder={m.welcome_provider_rule_placeholder()}
              class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
            />
          </div>
        {:else}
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
                class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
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
                  class="focus:border-black mt-1 h-10 w-full border border-black/20 bg-white px-3 text-sm outline-none"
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
        {/if}
        {#if error}
          <ErrorNotice
            class="text-xs leading-relaxed"
            {error}
            attempted="Connecting the AI provider with its API key and testing it during onboarding"
          />
        {/if}
        <button
          type="button"
          onclick={() => void connect()}
          disabled={connecting}
          class="flex h-11 w-full items-center justify-center bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-70"
        >
          {#if connecting}
            <LoaderCircle class="size-4 animate-spin" strokeWidth={1.75} />
            <span class="ml-2">{m.welcome_provider_connecting()}</span>
          {:else}
            {m.welcome_provider_connect()}
          {/if}
        </button>
        <p class="text-muted-foreground text-center text-xs leading-relaxed">
          {m.welcome_provider_verified_hint()}
        </p>
      </div>
    {:else if step === 'credentials' && deviceFlow === 'github_copilot'}
      <div class="mt-8 space-y-3">
        <p class="text-muted-foreground text-xs">
          {m.welcome_provider_model_label()} <span class="font-medium">{chosenChatModel}</span>
        </p>
        <p class="text-sm leading-relaxed">
          {m.welcome_provider_device_at()}
          {#if verificationUri}
            <button
              type="button"
              class="font-medium underline underline-offset-2"
              onclick={() => {
                if (verificationUri) window.open(verificationUri, '_blank', 'noopener,noreferrer')
              }}
            >
              {verificationUri}
            </button>
          {/if}
          {m.welcome_provider_device_enter()}
        </p>
        <p class="border-2 border-black px-4 py-3 text-center text-lg font-medium tracking-[0.3em]">
          {userCode ?? '…'}
        </p>
        {#if connecting}
          <p class="text-muted-foreground flex items-center gap-2 text-xs">
            <LoaderCircle class="size-3.5 animate-spin" strokeWidth={1.75} />
            {m.welcome_provider_waiting()}
          </p>
        {/if}
        {#if error}
          <ErrorNotice
            class="text-xs leading-relaxed"
            {error}
            attempted="Signing in to GitHub Copilot (device code) during onboarding"
          />
        {/if}
      </div>
    {/if}

    {#if step !== 'method' && step !== 'connected' && byokUiEnabled}
      <div class="mt-6 text-center">
        <button
          type="button"
          class="text-muted-foreground text-xs underline underline-offset-2 hover:text-foreground"
          onclick={back}
        >
          ← {m.welcome_back()}
        </button>
      </div>
    {/if}
  </div>
</div>
