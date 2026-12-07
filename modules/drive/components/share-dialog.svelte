<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check'
  import LinkIcon from '@lucide/svelte/icons/link'
  import { onMount } from 'svelte'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import {
    driveApi,
    type AccessLevel,
    type DriveItem,
    type GrantEntry,
    type GrantSubject,
    type ShareTargets,
  } from '$lib/drive/api'
  import { driveShownError } from '$lib/drive/shown-error'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Share a folder or file with people, groups or everyone in the company, at
   * view / edit / manage. A folder's sharing reaches everything inside it.
   * Copy link copies the item's address (what its row links to); it gives nobody access.
   */
  let { item, onclose }: { item: DriveItem; onclose: () => void } = $props()

  const LEVELS: Array<{ id: AccessLevel; label: string }> = [
    { id: 'view', label: m.drive_share_level_view() },
    { id: 'edit', label: m.drive_share_level_edit() },
    { id: 'manage', label: m.drive_share_level_manage() },
  ]

  let open = $state(true)
  let grants = $state<GrantEntry[]>([])
  let targets = $state<ShareTargets>({ people: [], groups: [] })
  /** What is typed in the search; picking a match clears it (so anything left here is not picked yet). */
  let query = $state('')
  /** The access level people get when picked; each row can change its own afterwards. */
  let pickLevel = $state<AccessLevel>('view')
  let error = $state<ShownError | null>(null)
  let announce = $state('')
  let loading = $state(true)
  let saving = $state(false)
  let copied = $state(false)
  let search = $state<HTMLInputElement | null>(null)

  const keyOf = (s: GrantSubject) =>
    s.kind === 'user' ? `user:${s.userId}` : s.kind === 'group' ? `group:${s.groupId}` : 'company'
  function labelOf(s: GrantSubject): string {
    if (s.kind === 'company') return m.drive_share_many_everyone()
    if (s.kind === 'group')
      return m.drive_share_many_group({
        name: targets.groups.find((g) => g.id === s.groupId)?.name ?? m.drive_share_unknown_group(),
      })
    const p = targets.people.find((x) => x.id === s.userId)
    return p ? `${p.name || p.email} (${p.email})` : m.drive_share_unknown_person()
  }
  const taken = $derived(new Set(grants.map((g) => keyOf(g.subject))))
  /** Everyone not in the share yet, narrowed by the search (name, email or group name). */
  const candidates = $derived.by(() => {
    const all: GrantSubject[] = [
      { kind: 'company' },
      ...targets.groups.map((g): GrantSubject => ({ kind: 'group', groupId: g.id })),
      ...targets.people.map((p): GrantSubject => ({ kind: 'user', userId: p.id })),
    ]
    const q = query.trim().toLowerCase()
    return all.filter((s) => !taken.has(keyOf(s)) && (!q || labelOf(s).toLowerCase().includes(q)))
  })
  const levelLabel = (l: AccessLevel) => LEVELS.find((x) => x.id === l)?.label ?? l

  onMount(async () => {
    try {
      const [g, t] = await Promise.all([driveApi.grants(item), driveApi.shareTargets()])
      grants = g.grants.map((x) => ({ subject: x.subject, level: x.level }))
      targets = t
    } catch (err) {
      error = driveShownError(err)
    } finally {
      loading = false
    }
  })

  /** Picking someone puts them in the share right away (Save applies it); there is no separate Add. */
  function pick(subject: GrantSubject) {
    if (taken.has(keyOf(subject))) return
    grants = [...grants, { subject, level: pickLevel }]
    announce = m.drive_share_added({ name: labelOf(subject), level: levelLabel(pickLevel) })
    query = ''
    error = null
    search?.focus()
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const first = candidates[0]
    if (query.trim() && first) pick(first)
  }

  async function copyLink() {
    error = null
    copied = false
    const path = item.type === 'folder' ? resolve(`/drive/folder/${item.id}`) : resolve(`/drive/file/${item.id}`)
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href)
      copied = true
      announce = m.drive_share_link_copied()
    } catch (err) {
      error = {
        error: m.drive_share_link_failed({ reason: err instanceof Error ? err.message : String(err) }),
        agent: null,
      }
    }
  }

  async function save() {
    error = null
    // Text left in the search was never picked: say so rather than saving without it.
    if (query.trim()) {
      error = {
        error: m.drive_share_typed_not_picked({ query: query.trim() }),
        agent: null,
      }
      search?.focus()
      return
    }
    saving = true
    try {
      await driveApi.setGrants(item, grants)
      await invalidateAll()
      open = false
      onclose()
    } catch (err) {
      error = driveShownError(err)
    } finally {
      saving = false
    }
  }
</script>

<Dialog.Root
  bind:open
  onOpenChange={(o) => {
    if (!o) onclose()
  }}
>
  <Dialog.Content class="max-w-lg grid-cols-[minmax(0,1fr)]" data-testid="drive-share-dialog">
    <Dialog.Header>
      <Dialog.Title>{m.drive_share_title({ name: item.name })}</Dialog.Title>
      <Dialog.Description>
        {item.type === 'folder' ? m.drive_share_description_folder() : m.drive_share_description_file()}
      </Dialog.Description>
    </Dialog.Header>

    {#if loading}
      <p class="text-sm text-muted-foreground">{m.drive_share_loading()}</p>
    {:else}
      <ul class="flex flex-col divide-y rounded-md border text-sm" data-testid="drive-share-list">
        {#each grants as g, i (keyOf(g.subject))}
          <li class="flex items-center gap-2 px-3 py-2" data-testid="drive-share-row">
            <span class="min-w-0 flex-1 truncate">{labelOf(g.subject)}</span>
            <select
              class="h-8 rounded-md border bg-background px-2"
              bind:value={grants[i]!.level}
              aria-label={m.drive_share_access_for({ name: labelOf(g.subject) })}
              data-testid="drive-share-level"
            >
              {#each LEVELS as l (l.id)}<option value={l.id}>{l.label}</option>{/each}
            </select>
            <button
              class="text-muted-foreground hover:text-foreground"
              onclick={() => (grants = grants.filter((_, j) => j !== i))}
              aria-label={m.drive_share_many_remove({ name: labelOf(g.subject) })}>{m.drive_share_remove()}</button
            >
          </li>
        {:else}
          <li class="px-3 py-3 text-muted-foreground">
            {item.type === 'folder' ? m.drive_share_only_you_folder() : m.drive_share_only_you_file()}
          </li>
        {/each}
      </ul>

      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <input
            bind:this={search}
            bind:value={query}
            type="search"
            class="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
            placeholder={m.drive_share_search_placeholder()}
            aria-label={m.drive_share_search_label()}
            aria-describedby="drive-share-pick-help"
            onkeydown={onSearchKeydown}
            data-testid="drive-share-pick"
          />
          <select
            class="h-9 rounded-md border bg-background px-2 text-sm"
            bind:value={pickLevel}
            aria-label={m.drive_share_pick_level_label()}
            data-testid="drive-share-pick-level"
          >
            {#each LEVELS as l (l.id)}<option value={l.id}>{l.label}</option>{/each}
          </select>
        </div>
        <p id="drive-share-pick-help" class="text-xs text-muted-foreground">
          {m.drive_share_pick_help()}
        </p>
        <section
          class="rounded-lg bg-muted p-1.5"
          aria-labelledby="drive-share-candidates-heading"
          data-testid="drive-share-candidates-area"
        >
          <h3 id="drive-share-candidates-heading" class="px-1.5 pt-0.5 pb-1 text-xs font-medium text-muted-foreground">
            {m.drive_share_candidates_heading()}
          </h3>
          <ul
            class="flex max-h-48 flex-col overflow-y-auto text-sm"
            aria-labelledby="drive-share-candidates-heading"
            data-testid="drive-share-candidates"
          >
            {#each candidates as c (keyOf(c))}
              <li>
                <button
                  type="button"
                  class="w-full truncate rounded-md px-1.5 py-1.5 text-left hover:bg-background focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  aria-label={m.drive_share_with({ name: labelOf(c) })}
                  onclick={() => pick(c)}
                  data-testid="drive-share-candidate">{labelOf(c)}</button
                >
              </li>
            {:else}
              <li
                class="px-1.5 py-1.5 text-muted-foreground"
                data-testid={query.trim() ? 'drive-share-no-match' : undefined}
              >
                {query.trim()
                  ? m.drive_share_no_match({ query: query.trim() })
                  : m.drive_share_everyone_added()}
              </li>
            {/each}
          </ul>
        </section>
      </div>
    {/if}
    <p class="sr-only" aria-live="polite">{announce}</p>

    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button variant="outline" size="sm" onclick={copyLink} data-testid="drive-share-copy-link">
        {#if copied}
          <CheckIcon class="size-4" aria-hidden="true" /> {m.drive_share_link_copied()}
        {:else}
          <LinkIcon class="size-4" aria-hidden="true" /> {m.drive_share_copy_link()}
        {/if}
      </Button>
      <p class="min-w-0 flex-1 text-xs text-muted-foreground">{m.drive_share_link_help()}</p>
    </div>

    {#if error}<ErrorNotice
        testid="drive-share-error"
        error={error.error}
        agent={error.agent}
        attempted={m.drive_share_attempted()}
      />{/if}
    <Dialog.Footer>
      <Button
        variant="outline"
        onclick={() => {
          open = false
          onclose()
        }}>{m.drive_share_cancel()}</Button
      >
      <Button onclick={save} disabled={saving || loading} data-testid="drive-share-save"
        >{m.drive_share_save()}</Button
      >
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
