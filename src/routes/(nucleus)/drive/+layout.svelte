<script lang="ts">
  import { Button } from '$lib/components/ui/button'
  import type { LayoutData } from './$types'
  import type { Snippet } from 'svelte'
  import ArchiveIcon from '@lucide/svelte/icons/archive'
  import FolderLockIcon from '@lucide/svelte/icons/folder-lock'
  import HardDriveIcon from '@lucide/svelte/icons/hard-drive'
  import LayersIcon from '@lucide/svelte/icons/layers'
  import MessageSquareIcon from '@lucide/svelte/icons/message-square'
  import PlusIcon from '@lucide/svelte/icons/plus'
  import TrashIcon from '@lucide/svelte/icons/trash-2'
  import UsersIcon from '@lucide/svelte/icons/users'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import DrivePrivacyNote from '$lib/components/drive/drive-privacy-note.svelte'
  import PageTitle from '$lib/components/page/page-title.svelte'
  import { driveSection, GITHUB_SOURCE, sourceSection, type DriveSection } from '../../../../contracts/sdk/official/published/drive/sections'
  import { ownerModuleBlurb } from '$lib/shell/module-copy'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The Drive area as an app (P-3): full width and height, no centred frame.
   * A left rail — its first 80px row is the one title slot (`PageTitle`: the mark, the one `h1`, its "?" (what Drive
   * is, who can see it), status) over a hairline — then My drive · Shared with me · Messages
   * · one section per read-only source root (e.g. GitHub, listed from the
   * roots that exist; "Connect GitHub" while there is no GitHub folder and the
   * person may connect one) · Archived · Trash, the storage note — and the browser
   * or file view beside it.
   * On narrow screens the rail becomes a bar above the content.
   */
  let { data, children }: { data: LayoutData; children: Snippet } = $props()

  type Section = {
    id: DriveSection
    label: string
    href:
      | '/drive'
      | '/drive/shared'
      | '/drive/messages'
      | '/drive/archived'
      | '/drive/trash'
      | '/drive/github'
      | `/drive/folder/${string}`
    query?: string
    icon: typeof HardDriveIcon
  }
  const before: Section[] = [
    { id: 'overview', label: m.drive_nav_overview(), href: '/drive', icon: LayersIcon },
    { id: 'mine', label: m.drive_nav_mine(), href: '/drive', query: 'origin=mine', icon: HardDriveIcon },
    { id: 'shared', label: m.drive_nav_shared(), href: '/drive/shared', icon: UsersIcon },
    { id: 'messages', label: m.drive_nav_messages(), href: '/drive/messages', icon: MessageSquareIcon },
  ]
  const after: Section[] = [
    { id: 'archived', label: m.drive_nav_archived(), href: '/drive/archived', icon: ArchiveIcon },
    { id: 'trash', label: m.drive_nav_trash(), href: '/drive/trash', icon: TrashIcon },
  ]
  const sections = $derived<Section[]>([
    ...before,
    ...data.sources.map((s) => ({
      id: sourceSection(s.source),
      label: s.name,
      href: `/drive/folder/${s.folderId}` as const,
      icon: FolderLockIcon,
    })),
    // No GitHub folder yet: the way to connect one, for those who may (its button moves into the folder after).
    ...(data.github && !data.sources.some((s) => s.source === GITHUB_SOURCE)
      ? [{ id: 'github' as const, label: m.drive_nav_connect_github(), href: '/drive/github' as const, icon: PlusIcon }]
      : []),
    ...after,
  ])
  const current = $derived(driveSection(page.url.pathname, data.rootHref, data.sources, page.url.search))
</script>

<div class="flex min-h-0 w-full flex-1 flex-col @2xl:flex-row" data-testid="drive-page">
  <aside
    class="flex shrink-0 flex-col border-b border-border bg-muted/20 pb-3 @2xl:w-64 @2xl:border-r @2xl:border-b-0 @2xl:pb-6"
    data-testid="drive-rail"
  >
    <!-- The one title slot: the rail's first 80px row, the mark 24px from the pane's top and left edges, a hairline under it. -->
    <PageTitle
      title={data.drive.name}
      part="drive"
      infoLabel={m.drive_nav_about({ name: data.drive.name })}
      infoTestId="drive-info"
      class="px-4 @2xl:border-b @2xl:border-border @2xl:px-6"
    >
      {#snippet info()}
        <p>{ownerModuleBlurb('drive', '')}</p>
        <DrivePrivacyNote />
      {/snippet}
    </PageTitle>
    <nav
      aria-label={m.drive_nav_sections()}
      class="flex gap-1 overflow-x-auto px-1 @2xl:mt-3 @2xl:flex-col @2xl:overflow-visible @2xl:px-3"
      data-testid="drive-nav"
    >
      {#each sections as section (section.id)}
        {@const Icon = section.icon}
        <!-- eslint-disable svelte/no-navigation-without-resolve -- section.href goes through resolve() before appending section.query -->
        <Button
          href={section.query
            ? `${resolve(section.href)}?${section.query}`
            : resolve(section.href)}
          variant={current === section.id ? 'secondary' : 'ghost'}
          aria-current={current === section.id ? 'page' : undefined}
          class="shrink-0 justify-start {current === section.id ? '' : 'text-muted-foreground'}"
          data-testid="drive-tab-{section.id}"
        >
          <Icon aria-hidden="true" />
          {section.label}
        </Button>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {/each}
    </nav>
    <div class="hidden flex-col gap-1 px-6 pt-6 text-xs text-muted-foreground @2xl:mt-auto @2xl:flex">
      {#if data.drive.storageUsed !== null}
        <span class="flex items-center gap-1.5">
          <HardDriveIcon class="size-3" aria-hidden="true" />
          <span data-testid="drive-storage">{m.drive_nav_storage_used({ used: data.drive.storageUsed })}</span>
        </span>
      {/if}
      <span>{m.drive_nav_storage_note()}</span>
    </div>
  </aside>
  <!-- Drive's pages are module islands (plan/phase-module-releases.md §10): the island's wrapper keeps the column's flex sizing.
       IslandHost prints `[data-island]` inside its own `display: contents` div, so the island is a grandchild here
       (`&>*>`); a direct-child selector never matched, the island grew to its content and the whole pane scrolled
       past the rail (owner 2026-12-21: the rail stays put, only the files scroll). -->
  <div
    class="flex min-h-0 min-w-0 flex-1 flex-col [&>*>[data-island]]:flex [&>*>[data-island]]:min-h-0 [&>*>[data-island]]:min-w-0 [&>*>[data-island]]:flex-1 [&>*>[data-island]]:flex-col"
  >
    {@render children()}
  </div>
</div>
