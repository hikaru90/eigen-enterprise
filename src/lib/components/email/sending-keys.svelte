<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { onMount } from 'svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
  import CopyButton from './copy-button.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Sending keys for the API page: one button makes a key that can only send
   * mail (MCP off), shows it once, and hands it to the parent so the curl
   * example fills in. Uses the one key store (/api/keys).
   */
  type Key = {
    id: string
    name: string
    keyPrefix: string
    mailSend: boolean
    lastUsedAt: string | null
    createdAt: string
  }

  let { canManage, onCreated }: { canManage: boolean; onCreated: (key: string | null) => void } =
    $props()

  let keys = $state<Key[]>([])
  let loaded = $state(false)
  let error = $state<ShownError | null>(null)
  /** What the page was doing when `error` happened (for the agent instructions). */
  let attempted = $state('')
  let name = $state('')
  let creating = $state(false)
  let newKey = $state<string | null>(null)

  async function load() {
    const res = await fetch('/api/keys', { credentials: 'include' })
    if (!res.ok) {
      error = { error: m.email_keys_load_failed({ status: res.status }), agent: null }
      attempted = m.email_keys_load_attempted()
      return
    }
    keys = ((await res.json()) as { keys: Key[] }).keys.filter((k) => k.mailSend)
    loaded = true
  }

  onMount(() => {
    void load()
  })

  async function create() {
    creating = true
    error = null
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || m.email_keys_default_name({ date: new Date().toLocaleDateString() }),
          mailSend: true,
          mcp: false,
        }),
      })
      if (!res.ok) {
        const shown = shownErrorOf(await res.json().catch(() => null))
        error = {
          error: m.email_keys_create_failed({ reason: shown?.error ?? `HTTP ${res.status}` }),
          agent: shown?.agent ?? null,
        }
        attempted = m.email_keys_create_attempted()
        return
      }
      newKey = ((await res.json()) as { key: string }).key
      onCreated(newKey)
      name = ''
      await load()
    } catch (e) {
      error = {
        error: m.email_keys_create_failed({ reason: e instanceof Error ? e.message : String(e) }),
        agent: null,
      }
      attempted = m.email_keys_create_attempted()
    } finally {
      creating = false
    }
  }

  async function revoke(key: Key) {
    if (!confirm(m.email_keys_revoke_confirm({ name: key.name }))) return
    const res = await fetch(`/api/keys/${key.id}`, { method: 'DELETE', credentials: 'include' })
    if (!res.ok) {
      error = { error: m.email_keys_revoke_failed({ name: key.name, status: res.status }), agent: null }
      attempted = m.email_keys_revoke_attempted()
      return
    }
    keys = keys.filter((k) => k.id !== key.id)
  }

  const when = (d: string | null) => (d ? new Date(d).toLocaleDateString() : m.email_keys_never())
</script>

<div data-testid="sending-keys">
  {#if newKey}
    <div class="rounded-lg border border-primary/40 px-4 py-3" data-testid="sending-key-new">
      <p class="text-sm font-medium">{m.email_keys_new()}</p>
      <div class="mt-2 flex items-start gap-1">
        <code
          class="min-w-0 flex-1 rounded-md bg-muted px-3 py-2 font-mono text-xs break-all"
          data-testid="sending-key-value">{newKey}</code
        >
        <CopyButton value={newKey} label={m.email_keys_copy()} />
      </div>
      <p class="mt-2 text-xs text-muted-foreground">
        {m.email_keys_new_hint_before()}
        <code class="font-mono">EE_API_KEY</code>{m.email_keys_new_hint_after()}
      </p>
      <Button
        class="mt-3"
        variant="outline"
        onclick={() => {
          newKey = null
          onCreated(null)
        }}>{m.email_keys_saved_it()}</Button
      >
    </div>
  {:else if canManage}
    <div class="flex flex-wrap items-end gap-3">
      <div class="grid min-w-56 flex-1 gap-1.5 sm:max-w-xs">
        <Label for="sending-key-name">{m.email_keys_name_label()}</Label>
        <Input
          id="sending-key-name"
          placeholder={m.email_keys_name_placeholder()}
          bind:value={name}
          disabled={creating}
        />
      </div>
      <Button onclick={() => void create()} disabled={creating} data-testid="create-sending-key">
        {creating ? m.email_creating() : m.email_keys_create()}
      </Button>
    </div>
  {:else}
    <p class="text-sm text-muted-foreground">{m.email_keys_owner_creates()}</p>
  {/if}

  <div class="mt-5">
    <Heading level={3}>{m.email_keys_heading()}</Heading>
    {#if !loaded && !error}
      <p class="mt-2 text-sm text-muted-foreground">{m.graph_loading()}</p>
    {:else if keys.length === 0}
      <p class="mt-2 text-sm text-muted-foreground" data-testid="sending-keys-empty">{m.email_none_yet()}</p>
    {:else}
      <ul class="mt-2 divide-y divide-border rounded-lg border border-border">
        {#each keys as key (key.id)}
          <li class="flex flex-wrap items-center gap-3 px-4 py-2.5" data-testid="sending-key-row">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium">{key.name}</span>
              <span class="block text-xs text-muted-foreground">
                <code class="font-mono">{key.keyPrefix}…</code> · {m.email_keys_used({ created: when(key.createdAt), used: when(key.lastUsedAt) })}
              </span>
            </span>
            {#if canManage}<Button variant="outline" onclick={() => void revoke(key)}
                >{m.email_keys_revoke()}</Button
              >{/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if error}<ErrorNotice {...error} {attempted} class="mt-2" />{/if}
  </div>
</div>
