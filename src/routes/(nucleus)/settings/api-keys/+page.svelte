<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { PageData } from './$types'
  import Check from '@lucide/svelte/icons/check'
  import CopyIcon from '@lucide/svelte/icons/copy'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { base } from '$app/paths'
  import { page } from '$app/stores'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime'
  import { docTitle } from '$lib/shell/title'

  let { data }: { data: PageData } = $props()

  // Generate dialog state
  let dialogOpen = $state(false)
  let keyName = $state('')
  let keyMailSend = $state(false)
  let keyMcp = $state(true)
  /** The one sender domain a mail key is limited to ('' = any; Owlery's domain-scoped keys). */
  let keyMailDomain = $state('')
  let generating = $state(false)
  let generatedKey = $state<string | null>(null)
  let copied = $state(false)
  let error = $state<string | null>(null)
  let keys = $state<PageData['keys']>(data.keys)

  // Delete confirmation state
  let confirmDeleteOpen = $state(false)
  let keyToDelete = $state<{ id: string; name: string } | null>(null)
  let deleting = $state(false)

  let allKeys = $derived(
    [...keys]
      .map((k) => ({
        ...k,
        _sortDate: new Date(k.createdAt),
      }))
      .sort((a, b) => b._sortDate.getTime() - a._sortDate.getTime()),
  )

  function formatRelativeTime(date: Date | null): string {
    if (!date) return m.settings_apikeys_never_used()
    const rtf = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' })
    const diffMs = new Date(date).getTime() - Date.now()
    const diffSec = Math.round(diffMs / 1000)
    const diffMin = Math.round(diffSec / 60)
    const diffHr = Math.round(diffMin / 60)
    const diffDay = Math.round(diffHr / 24)
    if (Math.abs(diffSec) < 60) return rtf.format(diffSec, 'second')
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute')
    if (Math.abs(diffHr) < 24) return rtf.format(diffHr, 'hour')
    return rtf.format(diffDay, 'day')
  }

  function openDialog() {
    keyName = ''
    keyMailSend = false
    keyMailDomain = ''
    generatedKey = null
    error = null
    copied = false
    dialogOpen = true
  }

  function closeDialog() {
    dialogOpen = false
    setTimeout(() => {
      keyName = ''
      generatedKey = null
      error = null
      copied = false
      generating = false
    }, 200)
  }

  async function generateKey() {
    const trimmed = keyName.trim()
    if (!trimmed) {
      error = m.settings_apikeys_name_required()
      return
    }
    generating = true
    error = null
    try {
      const res = await fetch(`${base}/api/keys`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          mailSend: keyMailSend,
          mcp: keyMcp,
          ...(keyMailSend && keyMailDomain ? { mailDomain: keyMailDomain } : {}),
        }),
      })
      if (!res.ok) {
        const text = await res.text().catch(() => m.settings_apikeys_unknown_error())
        throw new Error(text)
      }
      const result = await res.json()
      generatedKey = result.key
      keys = [
        ...keys,
        {
          id: result.id,
          name: result.name,
          keyPrefix: result.prefix,
          isActive: true as const,
          mailSend: result.mailSend,
          mailManage: result.mailManage,
          mcp: result.mcp,
          mailDomain: result.mailDomain ?? null,
          lastUsedAt: null,
          createdAt: new Date(),
        },
      ]
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      generating = false
    }
  }

  async function copyKey() {
    if (!generatedKey) return
    await navigator.clipboard.writeText(generatedKey)
    copied = true
    setTimeout(() => (copied = false), 2000)
  }

  async function setScope(id: string, patch: { mailSend?: boolean; mailManage?: boolean; mcp?: boolean; mailDomain?: string | null }) {
    error = null
    const res = await fetch(`${base}/api/keys/${id}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) {
      error = m.settings_apikeys_change_failed({ status: res.status })
      return
    }
    keys = keys.map((k) => (k.id === id ? { ...k, ...patch } : k))
  }

  function confirmDelete(id: string, name: string) {
    keyToDelete = { id, name }
    confirmDeleteOpen = true
  }

  async function deleteKey() {
    if (!keyToDelete) return
    deleting = true
    error = null
    try {
      const res = await fetch(`${base}/api/keys/${keyToDelete.id}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      if (!res.ok) throw new Error(m.settings_apikeys_delete_failed())
      keys = keys.filter((k) => k.id !== keyToDelete!.id)
      confirmDeleteOpen = false
      keyToDelete = null
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      deleting = false
    }
  }
</script>

<svelte:head>
  <title>{docTitle(m.settings_section_api_keys(), m.settings_title())}</title>
</svelte:head>

<div class="space-y-6">
  <header>
    <SettingsHeader title={m.settings_section_api_keys()}>
      {#snippet description()}
        {m.settings_apikeys_intro()}
      {/snippet}
    </SettingsHeader>
  </header>

  <!-- Usage instructions -->
  <div class="rounded-sm border border-black/10 px-4 py-3 dark:border-white/10 space-y-3">
    <div>
      <p class="text-xs font-medium text-foreground">{m.settings_apikeys_mcp_title()}</p>
      <p class="text-muted-foreground mt-1 text-xs leading-relaxed">
        {m.settings_apikeys_mcp_body()}
      </p>
    </div>

    <div class="space-y-1.5">
      <p class="text-xs font-medium text-foreground">{m.settings_apikeys_endpoint()}</p>
      <code
        class="block text-xs font-mono break-all rounded-sm bg-black/5 dark:bg-white/5 px-2 py-1.5 text-foreground"
        >{$page.url.origin}{base}/api/mcp</code
      >
    </div>

    <div class="space-y-1.5">
      <p class="text-xs font-medium text-foreground">{m.settings_apikeys_header()}</p>
      <code
        class="block text-xs font-mono rounded-sm bg-black/5 dark:bg-white/5 px-2 py-1.5 text-foreground"
        >Authorization: Bearer &lt;your-api-key&gt;</code
      >
    </div>

    <div class="space-y-1.5">
      <p class="text-xs font-medium text-foreground">{m.settings_apikeys_example()}</p>
      <pre
        class="text-xs font-mono leading-relaxed rounded-sm bg-black/5 dark:bg-white/5 px-2 py-1.5 text-foreground overflow-x-auto">{`{
  "mcpServers": {
    "eigen": {
      "url": "${$page.url.origin}${base}/api/mcp",
      "headers": {
        "Authorization": "Bearer <your-api-key>"
      }
    }
  }
}`}</pre>
    </div>
  </div>

  <Card.Root
    class="ring-0 shadow-[4px_4px_0_0_rgb(17_17_17_/_0.08)] dark:shadow-none border border-black/10 bg-card dark:border-border"
  >
    <Card.Header>
      <Card.Title class="text-sm">{m.settings_apikeys_generate_title()}</Card.Title>
      <Card.Description class="text-muted-foreground text-xs">
        {m.settings_apikeys_generate_description()}
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <Button variant="outline" size="sm" class="rounded-[4px]" onclick={openDialog}>
        {m.settings_apikeys_generate_new()}
      </Button>
    </Card.Content>
  </Card.Root>

  <Card.Root
    class="ring-0 shadow-[4px_4px_0_0_rgb(17_17_17_/_0.08)] dark:shadow-none border border-black/10 bg-card dark:border-border"
  >
    <Card.Header>
      <Card.Title class="text-sm">{m.settings_apikeys_yours()}</Card.Title>
    </Card.Header>
    <Card.Content>
      {#if allKeys.length === 0}
        <p class="text-muted-foreground text-xs">{m.settings_apikeys_empty()}</p>
      {:else}
        <div class="space-y-2">
          {#each allKeys as key (key.id)}
            <div
              class="flex items-center justify-between rounded-sm border border-black/10 px-3 py-2 dark:border-white/10"
            >
              <div class="min-w-0 flex-1">
                <p class="truncate text-xs font-medium text-foreground">{key.name}</p>
                {#if key.keyPrefix}
                  <p class="text-muted-foreground truncate text-xs font-mono">
                    {key.keyPrefix}
                  </p>
                {:else}
                  <p class="text-muted-foreground text-xs italic">{m.settings_apikeys_no_key()}</p>
                {/if}
                {#if key.createdAt}
                  <p class="text-muted-foreground text-xs">
                    {m.settings_apikeys_created({ date: new Date(key.createdAt).toLocaleDateString() })}
                  </p>
                {/if}
                <p
                  class="text-xs {key.lastUsedAt
                    ? 'text-muted-foreground'
                    : 'text-muted-foreground'}"
                >
                  {key.lastUsedAt
                    ? m.settings_apikeys_last_used({ when: formatRelativeTime(key.lastUsedAt) })
                    : m.settings_apikeys_never_used()}
                </p>
              </div>
              <label class="ml-2 flex shrink-0 items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={key.mcp}
                  onchange={(e) => void setScope(key.id, { mcp: e.currentTarget.checked })}
                />
                MCP
              </label>
              <label class="ml-2 flex shrink-0 items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={key.mailSend}
                  onchange={(e) => void setScope(key.id, { mailSend: e.currentTarget.checked })}
                />
                {m.settings_apikeys_can_send_mail()}
              </label>
              <label class="ml-2 flex shrink-0 items-center gap-1.5 text-xs" title={m.settings_apikeys_can_manage_mail_hint()}>
                <input
                  type="checkbox"
                  checked={key.mailManage}
                  onchange={(e) => void setScope(key.id, { mailManage: e.currentTarget.checked })}
                />
                {m.settings_apikeys_can_manage_mail()}
              </label>
              {#if (key.mailSend || key.mailManage) && data.mailDomains.length > 0}
                <label class="ml-2 flex shrink-0 items-center gap-1.5 text-xs">
                  <span class="sr-only">{m.settings_apikeys_mail_domain()}</span>
                  <select
                    class="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs"
                    value={key.mailDomain ?? ''}
                    onchange={(e) => void setScope(key.id, { mailDomain: e.currentTarget.value || null })}
                    data-testid={`apikey-domain-${key.id}`}
                  >
                    <option value="">{m.settings_apikeys_any_domain()}</option>
                    {#each data.mailDomains as d (d)}<option value={d}>{m.settings_apikeys_only_domain({ domain: d })}</option>{/each}
                  </select>
                </label>
              {/if}
              <button
                type="button"
                class="ml-2 shrink-0 rounded-sm p-1.5 text-muted-foreground hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950"
                onclick={() => confirmDelete(key.id, key.name)}
                aria-label={m.settings_apikeys_delete_key()}
              >
                <Trash2 class="size-3.5" strokeWidth={1.75} />
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </Card.Content>
  </Card.Root>

  {#if error}
    <ErrorNotice
      class="items-center text-xs text-center"
      {error}
      attempted="Changing or revoking an API key in Settings → API keys"
    />
  {/if}
</div>

<!-- Generate key dialog -->
<Dialog.Root bind:open={dialogOpen}>
  <Dialog.Content class="max-w-sm rounded-[4px]">
    {#if !generatedKey}
      <Dialog.Header>
        <Dialog.Title>{m.settings_apikeys_new_title()}</Dialog.Title>
        <Dialog.Description>{m.settings_apikeys_new_description()}</Dialog.Description>
      </Dialog.Header>

      <div class="space-y-1.5">
        <Label for="key-name" class="text-xs">{m.settings_apikeys_key_name()}</Label>
        <Input
          id="key-name"
          class="rounded-[4px] text-xs h-8"
          placeholder={m.settings_apikeys_key_name_placeholder()}
          bind:value={keyName}
          onkeydown={(e) => {
            if (e.key === 'Enter') void generateKey()
          }}
          disabled={generating}
          autofocus
        />
        <label class="flex items-center gap-1.5 pt-1 text-xs">
          <input type="checkbox" bind:checked={keyMcp} disabled={generating} />
          {m.settings_apikeys_mcp_access()}
        </label>
        <label class="flex items-center gap-1.5 pt-1 text-xs">
          <input type="checkbox" bind:checked={keyMailSend} disabled={generating} />
          {m.settings_apikeys_mail_access()}
        </label>
        {#if keyMailSend && data.mailDomains.length > 0}
          <label class="flex items-center gap-1.5 pt-1 text-xs">
            {m.settings_apikeys_mail_domain()}
            <select class="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs" bind:value={keyMailDomain} disabled={generating}>
              <option value="">{m.settings_apikeys_any_domain()}</option>
              {#each data.mailDomains as d (d)}<option value={d}>{d}</option>{/each}
            </select>
          </label>
        {/if}
        {#if error}
          <ErrorNotice
            class="text-xs"
            {error}
            attempted="Creating an API key in Settings → API keys"
          />
        {/if}
      </div>

      <Dialog.Footer>
        <Button
          variant="outline"
          size="sm"
          class="rounded-[4px]"
          onclick={closeDialog}
          disabled={generating}
        >
          {m.settings_apikeys_cancel()}
        </Button>
        <Button
          size="sm"
          class="rounded-[4px]"
          onclick={() => void generateKey()}
          disabled={generating}
        >
          {generating ? m.settings_apikeys_generating() : m.settings_apikeys_generate()}
        </Button>
      </Dialog.Footer>
    {:else}
      <Dialog.Header>
        <Dialog.Title>{m.settings_apikeys_your_new_title()}</Dialog.Title>
        <Dialog.Description>
          {m.settings_apikeys_copy_now()}
        </Dialog.Description>
      </Dialog.Header>

      <div class="space-y-2">
        <div class="relative">
          <code
            class="block break-all rounded-sm border border-black/10 bg-black/5 px-3 py-2.5 pr-9 text-xs leading-relaxed text-foreground dark:border-white/10 dark:bg-white/5"
            >{generatedKey}</code
          >
          <button
            type="button"
            class="absolute right-1.5 top-1.5 rounded-sm p-1 text-muted-foreground hover:bg-black/10 dark:hover:bg-white/10"
            onclick={() => void copyKey()}
            aria-label={m.settings_apikeys_copy_key()}
          >
            {#if copied}
              <Check class="size-4 text-green-500 dark:text-success" strokeWidth={2} />
            {:else}
              <CopyIcon class="size-4" strokeWidth={1.75} />
            {/if}
          </button>
        </div>
        <p class="text-xs text-amber-600 dark:text-amber-400">
          {m.settings_apikeys_not_shown_again()}
        </p>
      </div>

      <Dialog.Footer>
        <Button size="sm" class="rounded-[4px]" onclick={closeDialog}>{m.settings_apikeys_done()}</Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<!-- Delete confirmation dialog -->
<Dialog.Root bind:open={confirmDeleteOpen}>
  <Dialog.Content class="max-w-sm rounded-[4px]">
    <Dialog.Header>
      <Dialog.Title>{m.settings_apikeys_delete_title()}</Dialog.Title>
      <Dialog.Description>
        {m.settings_apikeys_delete_confirm({ name: keyToDelete?.name ?? '' })}
      </Dialog.Description>
    </Dialog.Header>
    <Dialog.Footer>
      <Button
        variant="outline"
        size="sm"
        class="rounded-[4px]"
        onclick={() => {
          confirmDeleteOpen = false
          keyToDelete = null
        }}
        disabled={deleting}
      >
        {m.settings_apikeys_cancel()}
      </Button>
      <Button
        variant="destructive"
        size="sm"
        class="rounded-[4px]"
        onclick={() => void deleteKey()}
        disabled={deleting}
      >
        {deleting ? m.settings_apikeys_deleting() : m.settings_apikeys_delete()}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
