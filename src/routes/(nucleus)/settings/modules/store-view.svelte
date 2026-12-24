<script lang="ts">
  import type { StoreEntry, StoreListing } from '../../../../lib/core-modules/company-modules/store-types'
  import type { PluginRow } from './+page.server'
  import type { OwnModules, StoreView } from './modules-data.server'
  import { applyAction, enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SettingsRow from '$lib/components/settings/settings-row.svelte'
  import SettingsRows from '$lib/components/settings/settings-rows.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import * as Empty from '$lib/components/ui/empty'
  import { SearchField } from '$lib/components/ui/search-field'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Text } from '$lib/components/ui/typography'
  import type { ErrorReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import AddModuleDialog from './add-module-dialog.svelte'

  /**
   * Settings → Modules › Store: what this company sent to the store and where each stands, then one list of
   * every module there is, the official ones (already on this server) included, with exactly one button each.
   * The store is asked while the page is already there; out of reach, it says so and the rest still works.
   */
  let {
    store,
    official,
    own,
    isOwner,
    onask,
  }: {
    store: Promise<StoreView>
    official: readonly PluginRow[]
    own: OwnModules
    isOwner: boolean
    /** Opens the dialog that shows what a module may do before it is installed. */
    onask: (entry: StoreEntry) => void
  } = $props()

  /** The last answer stays on screen while the page asks again after an action, so nothing jumps. */
  let last: StoreView | null = null
  const answer = $derived.by(() => {
    const box = $state<{ view: StoreView | null }>({ view: last })
    void store.then((view) => {
      last = view
      box.view = view
    })
    return box
  })
  const view = $derived(answer.view)

  let search = $state('')
  let retrying = $state(false)
  let addDialog = $state<ReturnType<typeof AddModuleDialog> | null>(null)

  export function add(): void {
    addDialog?.start()
  }

  type Row = Pick<StoreEntry, 'id' | 'name' | 'publisher' | 'action' | 'installedVersion'> & {
    description: string
    version: string
    /** Its id on the Installed view. */
    installedId: string
    /** The store's entry; null for an official module. */
    entry: StoreEntry | null
  }

  const rows = $derived<Row[]>([
    ...(view?.ok ? view.modules : []).map((entry) => ({ ...entry, installedId: `x-${entry.id}`, entry })),
    ...official.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description ?? '',
      publisher: 'eigenEnterprise',
      version: p.release?.version ?? p.version,
      installedVersion: p.release?.version ?? p.version,
      action: 'installed' as const,
      installedId: p.id,
      entry: null,
    })),
  ])
  const wanted = $derived(search.trim().toLowerCase())
  const shown = $derived(
    rows.filter((r) => r.name.toLowerCase().includes(wanted) || r.description.toLowerCase().includes(wanted)),
  )

  type Added = StoreListing['submissions'][number] & { live: StoreEntry | null }
  /** Each module this company sent, as its newest version stands (the store answers newest first). */
  const added = $derived.by<Added[]>(() => {
    if (!view?.ok) return []
    const { modules, submissions } = view
    return submissions
      .filter((s, i) => submissions.findIndex((other) => other.module_id === s.module_id) === i)
      .map((s) => ({ ...s, live: modules.find((e) => e.mine && e.id === s.module_id) ?? null }))
  })

  /** Made here: on this server, and not what the store lists under the same id from someone else. */
  const built = $derived(
    own.ok
      ? own.modules.filter(
          (mod) =>
            !(view?.ok && view.modules.some((e) => e.id === mod.id && !e.mine && e.action !== 'blocked')),
        )
      : [],
  )

  let withdrawing = $state.raw<{ id: string; name: string } | null>(null)
  let withdrawOpen = $state(false)
  let withdrawBusy = $state(false)
  let withdrawFailure = $state.raw<ErrorReport | null>(null)

  async function retry() {
    retrying = true
    await invalidateAll()
    await store
    retrying = false
  }
</script>

{#snippet addedTitle(item: Added)}
  <span class="min-w-0 wrap-break-word">{item.name}</span>
  {#if item.state === 'waiting'}
    <Badge variant="outline" dot="wait">{m.settings_modules_added_waiting()}</Badge>
  {:else if item.state === 'declined'}
    <Badge variant="outline" dot="bad">{m.settings_modules_added_declined()}</Badge>
  {:else if item.live}
    <Badge variant="outline" dot="on">{m.settings_modules_added_approved()}</Badge>
  {:else}
    <Badge variant="outline" dot="off">{m.settings_modules_added_withdrawn()}</Badge>
  {/if}
{/snippet}

<div class="flex flex-col gap-8" data-testid="module-store">
  {#if added.length > 0}
    <SettingsRows title={m.settings_modules_added_title()} testid="store-added">
      {#each added as item (item.module_id)}
        <SettingsRow testid={`store-added-${item.module_id}`}>
          {#snippet title()}{@render addedTitle(item)}{/snippet}
          {#snippet help()}
            <p>
              {m.settings_modules_store_version({ version: item.version })} · {m.settings_modules_store_by({ publisher: item.publisher })}
            </p>
            {#if item.state === 'waiting'}<p>{m.settings_modules_added_waiting_help()}</p>{/if}
            {#if item.state === 'declined' && item.reason}<p class="text-destructive wrap-break-word">{item.reason}</p>{/if}
            {#if item.state !== 'approved' && item.live}
              <p>{m.settings_modules_added_live({ version: item.live.version })}</p>
            {/if}
          {/snippet}
          {#snippet control()}
            {#if item.live}
              <Button
                type="button"
                variant="outline"
                aria-label={m.settings_modules_withdraw_label({ name: item.name })}
                onclick={() => {
                  withdrawing = { id: item.module_id, name: item.name }
                  withdrawFailure = null
                  withdrawOpen = true
                }}
                data-testid={`store-withdraw-${item.module_id}`}>{m.settings_modules_withdraw()}</Button
              >
            {/if}
          {/snippet}
        </SettingsRow>
      {/each}
    </SettingsRows>
  {/if}

  <section class="flex flex-col gap-3">
    <!-- Held back until the store answers: what you added goes above it and would push it down. -->
    {#if view}
      <SearchField
        bind:value={search}
        placeholder={m.settings_modules_store_search()}
        aria-label={m.settings_modules_store_search()}
        data-testid="store-search"
      />
    {/if}

    {#if view && !view.ok}
      <div class="rounded-lg border border-border bg-card p-4">
        <ErrorNotice
          title={m.settings_modules_store_unreachable()}
          error={view.error}
          agent={view.agent}
          attempted={m.settings_modules_store_attempted()}
          testid="store-unreachable"
        >
          <Text as="p" size="small" tone="muted">{m.settings_modules_store_unreachable_help()}</Text>
          <div class="flex items-center py-1">
            <Button type="button" variant="outline" disabled={retrying} onclick={retry} data-testid="store-retry"
              >{retrying ? m.settings_modules_store_retrying() : m.settings_modules_store_retry()}</Button
            >
          </div>
        </ErrorNotice>
      </div>
    {:else if view?.ok && view.modules.length === 0 && wanted === ''}
      <Text as="p" size="small" tone="muted" data-testid="store-empty">{m.settings_modules_store_empty()}</Text>
    {/if}

    {#if !view}
      <div role="status" aria-label={m.settings_modules_store_loading()} data-testid="store-loading" class="flex flex-col gap-3">
        <Skeleton class="h-(--control-h) w-full" />
        <SettingsRows>
          {#each [0, 1, 2, 3, 4, 5] as i (i)}
            <div class="flex h-23 items-center justify-between gap-6 px-4">
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <Skeleton class="h-4 w-32" />
                <Skeleton class="h-3 w-3/4" />
                <Skeleton class="h-3 w-40" />
              </div>
              <Skeleton class="h-(--control-h) w-32" />
            </div>
          {/each}
        </SettingsRows>
      </div>
    {:else if shown.length === 0}
      <Empty.Root class="border" data-testid="store-no-match">
        <Empty.Header>
          <Empty.Title>{m.settings_modules_store_no_match()}</Empty.Title>
          <Empty.Description>{m.settings_modules_store_no_match_help()}</Empty.Description>
        </Empty.Header>
        <Empty.Content>
          <Button type="button" variant="outline" onclick={() => (search = '')}>{m.settings_modules_store_clear()}</Button>
        </Empty.Content>
      </Empty.Root>
    {:else}
      <SettingsRows testid="store-list">
        {#each shown as row (row.installedId)}
          <SettingsRow testid={`store-module-${row.installedId}`}>
            {#snippet title()}<span class="min-w-0 wrap-break-word">{row.name}</span>{/snippet}
            {#snippet help()}
              {#if row.description}<p class="wrap-break-word">{row.description}</p>{/if}
              <p class="wrap-break-word">
                {m.settings_modules_store_by({ publisher: row.publisher })} · {row.action === 'update' && row.installedVersion
                  ? m.settings_modules_store_version_here({ version: row.version, here: row.installedVersion })
                  : m.settings_modules_store_version({ version: row.version })}
              </p>
              {#if row.action === 'blocked'}
                <p class="text-foreground" data-testid="store-blocked">{m.settings_modules_store_blocked({ id: row.id })}</p>
              {/if}
            {/snippet}
            {#snippet control()}
              <!-- One width, so the buttons of every row share both edges. -->
              {#if row.action === 'installed'}
                <Button
                  href="{resolve('/settings/modules')}#plugin-{row.installedId}"
                  variant="ghost"
                  class="w-32"
                  aria-label={m.settings_modules_store_installed_label({ name: row.name })}>{m.settings_modules_store_installed()}</Button
                >
              {:else if row.action !== 'blocked' && row.entry}
                {@const entry = row.entry}
                <Button
                  type="button"
                  variant="outline"
                  class="w-32"
                  aria-label={row.action === 'update'
                    ? m.settings_modules_store_update_label({ name: row.name })
                    : m.settings_modules_store_install_label({ name: row.name })}
                  onclick={() => onask(entry)}
                  >{row.action === 'update' ? m.settings_modules_store_update() : m.settings_modules_store_install()}</Button
                >
              {/if}
            {/snippet}
          </SettingsRow>
        {/each}
      </SettingsRows>
    {/if}
  </section>
</div>

<AddModuleDialog bind:this={addDialog} {built} sharing={own.ok ? own.sharing : null} {isOwner} />

<AlertDialog.Root bind:open={withdrawOpen}>
  <AlertDialog.Content data-testid="store-withdraw-dialog">
    <AlertDialog.Header>
      <AlertDialog.Title>{m.settings_modules_withdraw_title({ name: withdrawing?.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{m.settings_modules_withdraw_help()}</AlertDialog.Description>
    </AlertDialog.Header>
    {#if withdrawFailure}
      <ErrorNotice
        error={withdrawFailure.error}
        agent={withdrawFailure.agent}
        attempted={m.settings_modules_withdraw_attempted({ id: withdrawing?.id ?? '' })}
      />
    {/if}
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.settings_modules_cancel()}</AlertDialog.Cancel>
      <form
        method="post"
        action="?view=store&/storeWithdraw"
        use:enhance={() => {
          withdrawBusy = true
          withdrawFailure = null
          return async ({ result, update }) => {
            if (result.type === 'success') {
              await update()
              withdrawOpen = false
            } else if (result.type === 'failure') withdrawFailure = result.data as unknown as ErrorReport
            else await applyAction(result)
            withdrawBusy = false
          }
        }}
      >
        <input type="hidden" name="id" value={withdrawing?.id ?? ''} />
        <Button type="submit" variant="destructive" disabled={withdrawBusy} data-testid="store-withdraw-confirm"
          >{m.settings_modules_withdraw_confirm()}</Button
        >
      </form>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
