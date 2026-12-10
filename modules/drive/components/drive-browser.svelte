<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- every href is built with resolve() or comes from the server's path root */
  import ArchiveIcon from '@lucide/svelte/icons/archive'
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
  import FileIcon from '@lucide/svelte/icons/file'
  import FileTextIcon from '@lucide/svelte/icons/file-text'
  import FolderIcon from '@lucide/svelte/icons/folder'
  import FolderLockIcon from '@lucide/svelte/icons/folder-lock'
  import FolderPlusIcon from '@lucide/svelte/icons/folder-plus'
  import FolderUpIcon from '@lucide/svelte/icons/folder-up'
  import HardDriveIcon from '@lucide/svelte/icons/hard-drive'
  import ImageIcon from '@lucide/svelte/icons/image'
  import LayoutGridIcon from '@lucide/svelte/icons/layout-grid'
  import ListIcon from '@lucide/svelte/icons/list'
  import LockIcon from '@lucide/svelte/icons/lock'
  import MessageSquareIcon from '@lucide/svelte/icons/message-square'
  import PlusIcon from '@lucide/svelte/icons/plus'
  import PresentationIcon from '@lucide/svelte/icons/presentation'
  import SearchIcon from '@lucide/svelte/icons/search'
  import SheetIcon from '@lucide/svelte/icons/sheet'
  import UploadIcon from '@lucide/svelte/icons/upload'
  import UsersIcon from '@lucide/svelte/icons/users'
  import { onMount } from 'svelte'
  import { afterNavigate, beforeNavigate, goto, invalidate } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import {
    driveApi,
    formatSize,
    type DriveItem,
    type DriveOrigin,
    type ItemDescription,
  } from '$lib/drive/api'
  import { bulkOutcome, runBulk, type BulkOutcome, type BulkRequest } from '$lib/drive/bulk'
  import {
    datedLabel,
    driveItemKind,
    hasThumbnail,
    textPreviewOf,
    initialsOf,
    shortWhen,
    type DriveItemKind,
  } from '$lib/drive/display'
  import { driveUploads } from '$lib/drive/drive-uploads'
  import {
    bulkActions,
    clickSelect,
    headerState,
    keepOnly,
    selKey,
    toggleAll,
    type Selection,
  } from '$lib/drive/selection'
  import { driveShownError } from '$lib/drive/shown-error'
  import { collectDropped, droppedSources, entriesFromPicked, planUpload, type UploadPlan } from '$lib/drive/upload'
  import { NO_UPLOADS, type UploadManager, type UploadSnapshot } from '$lib/drive/upload-manager'
  import type { ShownError } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyPresence } from '$lib/presence/company-presence.svelte'
  import PresenceStack from '$lib/presence/presence-stack.svelte'
  import { nextSort, sortRows, type SortState } from '$lib/table/sort'
  import SortableHead from '$lib/table/sortable-head.svelte'
  import { DRIVE_LISTING, DRIVE_STORAGE } from '../invalidation'
  import DriveItemActions from './drive-item-actions.svelte'
  import DriveTextPreview from './drive-text-preview.svelte'
  import NameDialog from './name-dialog.svelte'
  import SelectionBar from './selection-bar.svelte'
  import UploadConflictDialog from './upload-conflict-dialog.svelte'
  import UploadTray from './upload-tray.svelte'

  /**
   * One Drive listing as a full-width app pane (P-3): a toolbar (path, search,
   * New folder, Upload (files; ▾ Files… / Folder…), New ▸ Folder / Document /
   * Table, list ⇄ grid), then
   * the items — a list (icon, name, owner, modified, size, sharing; actions on
   * hover) or a grid (image previews, type icons). Files and folders dropped
   * from the desktop upload here — or into the folder row they are dropped on
   * — with an overlay saying where; Upload ▾ Folder… picks a whole folder.
   * Uploads run in the background (the tab's upload manager, see
   * $lib/drive/upload-manager): nothing here is disabled or waits while they
   * run; the tray at the bottom corner shows each file's progress, failures
   * (Retry) and Cancel; each file shows up in its listing as soon as it
   * landed, and the listing alone is refreshed (`invalidate(DRIVE_LISTING)`,
   * one refresh per batch), never the whole page. Items the
   * person may edit can be dragged onto a folder row to move them there.
   * Rows can be selected (a checkbox each, the header's for the page,
   * shift-click for a range, Space on a row, Escape clears): a bar then
   * offers the acts valid for every selected item, sent as bulk tool calls
   * with every failed item named. The selection survives sorting and paging
   * and clears on navigation.
   * Drop targets are whatever folder rows and breadcrumbs above this folder are rendered now (looked up from
   * the drop's own element), so a folder created in this view takes drops at
   * once. The server checks every act again; the buttons only hide what the
   * person can't do anyway.
   * Who has a file or folder open right now sits at the end of its row or
   * card (plan/phase-multiplayer-presence.md, in the view); the page passes
   * the presence feed, null while it is off (the rows are then as before).
   */
  let {
    folderId,
    company,
    path = [],
    items,
    canEdit,
    origin = null,
    query = '',
    results = null,
    describe = {},
    emptyText = m.drive_browser_empty(),
    emptyHint = null,
    note = null,
    trashView = false,
    showToolbar = true,
    root = { label: m.drive_browser_my_drive(), href: '/drive' },
  }: {
    folderId: string | null
    /** The live presence feed (the nucleus layout's); null while it is off or for a view nobody can have open (Trash). */
    company: CompanyPresence | null
    path?: Array<{ id: string; name: string }>
    items: Listed[]
    canEdit: boolean
    /** Initial origin filter selected via URL (e.g. `?origin=mine` on `/drive`). */
    origin?: string | null
    query?: string
    results?: Listed[] | null
    /** Owner names and sharing per item, keyed `type:id` (the server's describeItems). */
    describe?: Record<string, ItemDescription>
    emptyText?: string
    /** A second line under the empty state (what to do instead). */
    emptyHint?: string | null
    /** A line under the toolbar (e.g. what Trash does). */
    note?: string | null
    trashView?: boolean
    showToolbar?: boolean
    /** Where the path starts: "My drive", "Shared with me" or "Messages" (from the server). */
    root?: { label: string; href: string }
  } = $props()

  /** The others who have this file or folder open now. */
  const hereOn = (item: Listed) =>
    company ? company.peopleOnItem(item.type === 'folder' ? 'drive_folder' : 'drive_file', item.id) : []

  const VIEW_KEY = 'drive-view'
  /** Large source folders stay responsive: render one page, not thousands of rows. */
  const PAGE_SIZE = 200
  type View = 'list' | 'grid'
  type Listed = DriveItem & {
    canEdit?: boolean
    canManage?: boolean
    origin?: DriveOrigin
    originLabel?: string
  }
  type KindFilter = 'all' | 'folder' | 'file'
  const KIND_FILTERS: ReadonlyArray<{ id: KindFilter; label: string }> = [
    { id: 'all', label: m.drive_browser_kind_all() },
    { id: 'folder', label: m.drive_browser_kind_folders() },
    { id: 'file', label: m.drive_browser_kind_files() },
  ]
  /** The type a Drive row's drag carries (moves within Drive, never an upload). */
  const ITEM_DRAG = 'application/x-ee-drive-item'

  let error = $state<ShownError | null>(null)
  let notice = $state<string | null>(null)
  /** A non-upload act (create, move, archive…) on its way; uploads never set it. */
  let busy = $state(false)
  let dragDepth = $state(0)
  let newMenuOpen = $state(false)
  let uploadMenuOpen = $state(false)
  /** The tab's upload manager (browser only: set on mount) and what it holds now. */
  let uploads = $state.raw<UploadManager | null>(null)
  let ups = $state.raw<UploadSnapshot>(NO_UPLOADS)
  let nameDialog = $state<{
    title: string
    label: string
    initial: string
    submit: (name: string) => Promise<void>
  } | null>(null)
  let fileInput = $state<HTMLInputElement | null>(null)
  let listEl = $state<HTMLElement | null>(null)
  let folderInput = $state<HTMLInputElement | null>(null)
  /** The Drive row being dragged (a move), while it is. */
  let draggedItem = $state<Listed | null>(null)
  /** The folder row under the current drag, when it takes the drop. */
  let dropFolder = $state<DropTarget | null>(null)
  let search = $state(query)
  let view = $state<View>('list')
  /** The page asked for, and the listing it was asked for in: new results (or a new folder) start at page 1. */
  let paging = $state.raw<{ of: Listed[] | null; page: number }>({ of: null, page: 1 })
  /** User-selected origin pill tied to the `origin` prop it was chosen under (resets when `origin` changes). */
  let pickedOrigin = $state.raw<{ forProp: string | null; value: string } | null>(null)
  let kindFilter = $state<KindFilter>('all')
  let selection = $state.raw<Selection>({ keys: new Set(), anchor: null })
  /** The last bulk act's failures (each item and why) and a call that failed as a whole. */
  let bulkFailed = $state.raw<BulkOutcome | null>(null)

  /**
   * The listing with what the uploads landed here since it was last loaded (each file shows up
   * the moment it is in; the background refresh then brings the server's own row). Search
   * results and Trash are the server's alone. At the top (`folderId` null) uploads go to My
   * drive, which only the overview lists.
   */
  const listed = $derived.by((): Listed[] => {
    const here = folderId !== null || root.href === '/drive'
    if (results || trashView || !here || ups.landed.length === 0) return items
    const known = items.map(selKey)
    const extra: Listed[] = []
    for (const l of ups.landed) {
      if (l.folderId !== folderId || known.includes(selKey(l.item))) continue
      known.push(selKey(l.item))
      extra.push({
        ...l.item,
        canEdit: true,
        ...(folderId === null ? { origin: 'mine' as const, originLabel: m.drive_browser_my_drive() } : {}),
      })
    }
    return extra.length > 0 ? [...items, ...extra] : items
  })
  const hasOverviewOrigins = $derived(
    !trashView && !results && listed.some((i) => i.origin !== undefined),
  )
  const sourceLabels = $derived(
    [
      ...new Set(
        listed.filter((i) => i.origin === 'source' && i.originLabel).map((i) => i.originLabel!),
      ),
    ].sort((a, b) => a.localeCompare(b)),
  )
  function normalizeOrigin(raw: string | null): string {
    if (raw === 'mine' || raw === 'shared' || raw === 'messages' || raw === 'source') return raw
    if (raw?.startsWith('source:') && sourceLabels.includes(raw.slice('source:'.length))) return raw
    return 'all'
  }
  const activeOrigin = $derived(
    pickedOrigin !== null && pickedOrigin.forProp === origin
      ? pickedOrigin.value
      : normalizeOrigin(origin),
  )
  const matchesOrigin = (item: Listed, selected: string) => {
    if (selected === 'all') return true
    if (selected.startsWith('source:')) {
      return item.origin === 'source' && item.originLabel === selected.slice('source:'.length)
    }
    return item.origin === selected
  }
  const slugify = (label: string) =>
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'item'
  const originPills = $derived.by(() => {
    if (!hasOverviewOrigins) return []
    const countFor = (key: string) => listed.filter((i) => matchesOrigin(i, key)).length
    const pills: Array<{
      key: string
      label: string
      kind: DriveOrigin | 'all'
      count: number
      testid: string
    }> = [
      { key: 'all', label: m.drive_browser_origin_all(), kind: 'all', count: listed.length, testid: 'drive-filter-all' },
      {
        key: 'mine',
        label: m.drive_browser_my_drive(),
        kind: 'mine',
        count: countFor('mine'),
        testid: 'drive-filter-mine',
      },
      {
        key: 'shared',
        label: m.drive_browser_shared_with_me(),
        kind: 'shared',
        count: countFor('shared'),
        testid: 'drive-filter-shared',
      },
      {
        key: 'messages',
        label: m.drive_browser_messages(),
        kind: 'messages',
        count: countFor('messages'),
        testid: 'drive-filter-messages',
      },
    ]
    for (const label of sourceLabels) {
      pills.push({
        key: `source:${label}`,
        label,
        kind: 'source',
        count: countFor(`source:${label}`),
        testid: `drive-filter-source-${slugify(label)}`,
      })
    }
    return pills
  })
  const filteredItems = $derived.by(() => {
    if (!hasOverviewOrigins) return listed
    return listed.filter(
      (item) =>
        matchesOrigin(item, activeOrigin) && (kindFilter === 'all' || item.type === kindFilter),
    )
  })
  type ColKey = 'name' | 'owner' | 'when' | 'from' | 'size'
  let sort = $state<SortState<ColKey>>(null)
  const sortColumns = {
    name: (i: Listed) => i.name,
    owner: (i: Listed) => describe[`${i.type}:${i.id}`]?.ownerName,
    when: (i: Listed) => new Date(whenOf(i)),
    from: (i: Listed) => (i.dated ? new Date(i.dated.at) : null),
    size: (i: Listed) => (i.type === 'file' ? i.size : null),
  }
  const unsorted = $derived(results ?? filteredItems)
  const shown = $derived(sortRows(unsorted, sort, sortColumns))
  const isFiltered = $derived(
    hasOverviewOrigins && (activeOrigin !== 'all' || kindFilter !== 'all'),
  )
  const pageCount = $derived(Math.max(1, Math.ceil(shown.length / PAGE_SIZE)))
  const requestedPage = $derived(paging.of === shown ? paging.page : 1)
  const currentPage = $derived(Math.min(requestedPage, pageCount))
  const firstShown = $derived((currentPage - 1) * PAGE_SIZE)
  const visible = $derived(shown.slice(firstShown, firstShown + PAGE_SIZE))
  const sortBy = (key: ColKey) => (sort = nextSort(sort, key))
  /** Shift-click ranges follow the list as shown (sorted, across pages). */
  const shownKeys = $derived(shown.map(selKey))
  const pageKeys = $derived(visible.map(selKey))
  const selectedItems = $derived(shown.filter((i) => selection.keys.has(selKey(i))))
  const pageState = $derived(headerState(selection.keys, pageKeys))
  const selectActions = $derived(bulkActions(selectedItems, trashView ? 'trash' : 'drive'))
  const dropEnabled = $derived(canEdit && !trashView)
  const dragging = $derived(dragDepth > 0)
  const dropDestination = $derived(
    dropFolder
      ? dropFolder.name
      : path.length > 0
        ? path[path.length - 1]!.name
        : hasOverviewOrigins || root.label === 'Overview'
          ? m.drive_browser_my_drive()
          : root.label,
  )
  /** A folder row that takes drops: one the person may edit, never the item being dragged itself. */
  const takesDrops = (item: Listed) =>
    dropEnabled && item.type === 'folder' && item.canEdit === true && item.id !== draggedItem?.id
  const draggable = (item: Listed) => !trashView && item.canEdit === true

  // A new place (folder, search, another list) starts with nothing selected.
  afterNavigate(() => clearSelection())

  /**
   * The navigation underway from this page (a file opened, another folder), until it has ended.
   * SvelteKit lets an invalidation started during a navigation take over and drops the navigation
   * (the page stays, "Loading the page…" stuck), so a refresh waits for it: a file opened just as an
   * upload batch settled (the listing refresh follows 250 ms later) never opened.
   */
  let leaving: Promise<void> | null = null
  /** This listing has left the page: a refresh that waited for the navigation has nothing to reload. */
  let gone = false
  beforeNavigate((nav) => {
    if (nav.willUnload) return
    // Landed or failed, it has ended (a failed navigation is SvelteKit's to show, not this refresh's).
    const ended = nav.complete.then(
      () => undefined,
      () => undefined,
    )
    leaving = ended
    void ended.then(() => {
      if (leaving === ended) leaving = null
    })
  })

  /** The listing and the storage figure, reloaded alone (not the whole page): after an act or uploads. */
  async function refreshListing() {
    while (leaving) await leaving
    if (gone) return
    await Promise.all([invalidate(DRIVE_LISTING), invalidate(DRIVE_STORAGE)])
  }

  onMount(() => {
    // Uploads outlive this page (the tab's manager): follow them, and refresh this listing for them.
    const manager = driveUploads()
    uploads = manager
    ups = manager.snapshot()
    const stopFollowing = manager.subscribe(() => (ups = manager.snapshot()))
    const stopRefreshing = manager.setRefresher(refreshListing)
    // Keyboard selection is the list's, delegated from its rows (Space on a row, Escape anywhere in it).
    listEl?.addEventListener('keydown', onListKeydown)
    try {
      const stored = localStorage.getItem(VIEW_KEY)
      if (stored === 'grid' || stored === 'list') view = stored
    } catch {
      // Storage blocked (private window): the list view stays.
    }
    return () => {
      gone = true
      stopFollowing()
      stopRefreshing()
    }
  })

  function setView(next: View) {
    view = next
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
  }

  function previousPage() {
    paging = { of: shown, page: Math.max(1, currentPage - 1) }
  }

  function nextPage() {
    paging = { of: shown, page: Math.min(pageCount, currentPage + 1) }
  }

  function selectOrigin(next: string) {
    pickedOrigin = { forProp: origin, value: next }
    paging = { of: null, page: 1 }
    keepShownSelected()
  }

  function selectKind(next: KindFilter) {
    kindFilter = next
    paging = { of: null, page: 1 }
    keepShownSelected()
  }

  function resetFilters() {
    pickedOrigin = { forProp: origin, value: 'all' }
    kindFilter = 'all'
    paging = { of: null, page: 1 }
    keepShownSelected()
  }

  function clearSelection() {
    selection = { keys: new Set(), anchor: null }
  }
  /** A filter hides rows: what it hides is no longer selected (no act on rows out of sight). */
  function keepShownSelected() {
    selection = { keys: keepOnly(selection.keys, shownKeys), anchor: selection.anchor }
  }
  function onCheck(event: MouseEvent, item: Listed) {
    selection = clickSelect(selection, shownKeys, selKey(item), event.shiftKey)
  }
  function onToggleAll() {
    selection = { keys: toggleAll(selection.keys, pageKeys), anchor: selection.anchor }
  }
  /** Space on a row (not on its own buttons or fields) toggles it; Escape clears the selection. */
  function onListKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && selection.keys.size > 0) {
      clearSelection()
      return
    }
    if (event.key !== ' ' || !(event.target instanceof Element)) return
    if (event.target.closest('button, input, select, textarea')) return
    const key = event.target.closest('[data-sel-key]')?.getAttribute('data-sel-key')
    if (!key) return
    event.preventDefault()
    selection = clickSelect(selection, shownKeys, key, event.shiftKey)
  }

  /** Runs a bulk act on the selection; failed items stay selected and are listed with why. */
  async function runSelected(req: BulkRequest) {
    const items = selectedItems
    const names = new Map(items.map((i) => [selKey(i), i.name]))
    error = null
    notice = null
    bulkFailed = null
    busy = true
    try {
      const out = bulkOutcome(
        req.action,
        await runBulk(req, items),
        (r) => names.get(selKey(r)) ?? r.id,
      )
      notice = out.notice
      bulkFailed = out.failed ? out : null
      selection = { keys: out.stopped ? new Set(names.keys()) : out.failedKeys, anchor: null }
      await refreshListing()
    } catch (err) {
      error = driveShownError(err)
    } finally {
      busy = false
    }
  }

  const folderHref = (id: string) => resolve(`/drive/folder/${id}`)
  const fileHref = (id: string) => resolve(`/drive/file/${id}`)
  const openHref = (item: DriveItem) =>
    item.type === 'folder' ? folderHref(item.id) : fileHref(item.id)
  const contentHref = (item: DriveItem) => `/api/drive/files/${item.id}/content`
  const hereHref = () => (folderId ? folderHref(folderId) : resolve('/drive'))

  async function run<T>(act: () => Promise<T>, ok?: string | ((out: T) => string)) {
    error = null
    notice = null
    bulkFailed = null
    busy = true
    try {
      const out = await act()
      if (ok) notice = typeof ok === 'function' ? ok(out) : ok
      await refreshListing()
    } catch (err) {
      error = driveShownError(err)
    } finally {
      busy = false
    }
  }

  /**
   * Hands a plan to the tab's upload manager for this view's folder and returns at once: the
   * uploads run in the background, nothing here waits or is disabled.
   */
  function upload(plan: UploadPlan) {
    if (!uploads) throw new Error(m.drive_browser_not_ready())
    uploads.add(plan, folderId)
  }

  function uploadPicked(input: HTMLInputElement) {
    const plan = planUpload(entriesFromPicked([...(input.files ?? [])]))
    input.value = ''
    try {
      upload(plan)
    } catch (err) {
      error = driveShownError(err)
    }
  }

  function pickFiles() {
    uploadMenuOpen = false
    fileInput?.click()
  }
  function pickFolder() {
    uploadMenuOpen = false
    folderInput?.click()
  }

  /** Where a drop lands: a folder row or a breadcrumb (only its id and name matter). */
  type DropTarget = { id: string; name: string }
  const carriesFiles = (event: DragEvent) =>
    [...(event.dataTransfer?.types ?? [])].includes('Files')
  /**
   * The folder this drag event is over, when it takes drops: a folder row, or a breadcrumb above
   * this folder (its access is the server's to check: a refusal shows in the upload tray).
   */
  function folderUnder(event: DragEvent): DropTarget | null {
    const el = event.target instanceof Element ? event.target.closest('[data-drop-folder],[data-drop-crumb]') : null
    const crumbId = el?.getAttribute('data-drop-crumb')
    if (crumbId) {
      const crumb = dropEnabled ? path.find((c) => c.id === crumbId && c.id !== folderId) : undefined
      return crumb && crumb.id !== draggedItem?.id ? { id: crumb.id, name: crumb.name } : null
    }
    const id = el?.getAttribute('data-drop-folder')
    const folder = id ? shown.find((i) => i.type === 'folder' && i.id === id) : undefined
    return folder && takesDrops(folder) ? folder : null
  }

  function onDragEnter(event: DragEvent) {
    if (!dropEnabled) return
    if (draggedItem) {
      dropFolder = folderUnder(event)
      if (dropFolder) event.preventDefault()
      return
    }
    if (!carriesFiles(event)) return
    event.preventDefault()
    dragDepth += 1
    dropFolder = folderUnder(event)
  }
  function onDragOver(event: DragEvent) {
    if (!dropEnabled) return
    if (draggedItem) {
      dropFolder = folderUnder(event)
      // Only a folder row takes a move; anywhere else the drop isn't offered.
      if (dropFolder) {
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      }
      return
    }
    if (!carriesFiles(event)) return
    event.preventDefault()
    dropFolder = folderUnder(event)
  }
  function onDragLeave(event: DragEvent) {
    if (!dropEnabled || draggedItem || !carriesFiles(event)) return
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) dropFolder = null
  }
  function onDrop(event: DragEvent) {
    event.preventDefault()
    const target = dropEnabled ? folderUnder(event) : null
    dragDepth = 0
    dropFolder = null
    if (!dropEnabled) return
    const moved = draggedItem
    if (moved) {
      draggedItem = null
      if (target)
        void run(() => driveApi.move(moved, target.id), m.drive_browser_moved_to({ name: moved.name, folder: target.name }))
      return
    }
    if (!event.dataTransfer || !carriesFiles(event)) return
    // Read the items now: the browser empties them once this handler returns.
    const sources = droppedSources(event.dataTransfer)
    if (!uploads) {
      error = driveShownError(new Error(m.drive_browser_not_ready()))
      return
    }
    uploads
      .addDropped((signal) => collectDropped(sources, signal), target ? target.id : folderId, target?.name ?? null)
      .catch(
        (err: unknown) =>
          (error = {
            error: m.drive_browser_drop_unreadable({ reason: err instanceof Error ? err.message : String(err) }),
            agent: null,
          }),
      )
  }

  function onRowDragStart(event: DragEvent, item: Listed) {
    if (!event.dataTransfer) return
    draggedItem = item
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(ITEM_DRAG, `${item.type}:${item.id}`)
  }
  function onRowDragEnd() {
    draggedItem = null
    dropFolder = null
  }

  function newFolder() {
    newMenuOpen = false
    nameDialog = {
      title: m.drive_browser_new_folder(),
      label: m.drive_browser_folder_name(),
      initial: '',
      submit: (name) =>
        run(() => driveApi.createFolder(folderId, name), m.drive_browser_folder_created({ name })),
    }
  }
  const NEW_DOCUMENT = {
    md: { title: m.drive_browser_new_document_title(), label: m.drive_browser_new_document_label(), initial: m.drive_browser_new_document_default() },
    csv: { title: m.drive_browser_new_table_title(), label: m.drive_browser_new_table_label(), initial: m.drive_browser_new_table_default() },
    xlsx: {
      title: m.drive_new_spreadsheet_title(),
      label: m.drive_new_spreadsheet_label(),
      initial: m.drive_new_spreadsheet_default(),
    },
  }
  function newDocument(kind: 'md' | 'csv' | 'xlsx') {
    newMenuOpen = false
    nameDialog = {
      ...NEW_DOCUMENT[kind],
      submit: async (name) => {
        error = null
        try {
          const file = await driveApi.createDocument(folderId, kind, name)
          await goto(fileHref(file.id))
        } catch (err) {
          error = driveShownError(err)
        }
      },
    }
  }

  function submitSearch(event: SubmitEvent) {
    event.preventDefault()
    paging = { of: null, page: 1 }
    const q = search.trim()
    void goto(q ? `${hereHref()}?q=${encodeURIComponent(q)}` : hereHref(), { keepFocus: true })
  }

  const ICONS: Record<DriveItemKind, typeof FileIcon> = {
    folder: FolderIcon,
    document: FileTextIcon,
    table: SheetIcon,
    image: ImageIcon,
    pdf: FileTextIcon,
    word: FileTextIcon,
    slides: PresentationIcon,
    sheet: SheetIcon,
    file: FileIcon,
  }
  /** Kind tiles in the brand palette (docs/brand-palette.md): tinted square, foreground icon. */
  const TILE: Record<DriveItemKind, string> = {
    folder: 'bg-primary/10 text-primary',
    document: 'bg-[#A3D8F4]/45 text-foreground/80 dark:bg-[#A3D8F4]/20',
    table: 'bg-[#B8E9D0]/70 text-foreground/80 dark:bg-[#B8E9D0]/20',
    image: 'bg-[#FE86B1]/30 text-foreground/80 dark:bg-[#FE86B1]/20',
    pdf: 'bg-[#FF4632]/15 text-foreground/80 dark:bg-[#FF4632]/20',
    word: 'bg-[#A3D8F4]/45 text-foreground/80 dark:bg-[#A3D8F4]/20',
    slides: 'bg-[#FFC107]/25 text-foreground/80 dark:bg-[#FFC107]/20',
    sheet: 'bg-[#B8E9D0]/70 text-foreground/80 dark:bg-[#B8E9D0]/20',
    file: 'bg-muted text-muted-foreground',
  }
  /** Brand CI color-coded origin styles (docs/brand-palette.md), contrast-safe in light and dark modes. */
  const ORIGIN_STYLE: Record<
    DriveOrigin,
    {
      badge: string
      tile: string
      tileRing: string
      pillActive: string
      dot: string
      icon: typeof HardDriveIcon
      fallbackLabel: string
    }
  > = {
    mine: {
      badge: 'bg-primary/12 text-primary border-primary/25',
      tile: 'bg-primary/12 text-primary ring-1 ring-inset ring-primary/20',
      tileRing: 'ring-1 ring-inset ring-primary/25',
      pillActive: 'border-primary bg-primary text-primary-foreground',
      dot: 'bg-primary',
      icon: HardDriveIcon,
      fallbackLabel: m.drive_browser_my_drive(),
    },
    shared: {
      badge:
        'bg-[#A3D8F4]/40 text-[#0B4F71] border-[#0062E6]/25 dark:bg-[#A3D8F4]/18 dark:text-[#A3D8F4] dark:border-[#A3D8F4]/35',
      tile: 'bg-[#A3D8F4]/45 text-[#0B4F71] dark:bg-[#A3D8F4]/20 dark:text-[#A3D8F4]',
      tileRing: 'ring-1 ring-inset ring-[#0062E6]/35 dark:ring-[#A3D8F4]/40',
      pillActive:
        'border-[#0062E6]/45 bg-[#A3D8F4]/55 text-[#0B4F71] dark:border-[#A3D8F4]/50 dark:bg-[#A3D8F4]/25 dark:text-[#A3D8F4]',
      dot: 'bg-[#0062E6] dark:bg-[#A3D8F4]',
      icon: UsersIcon,
      fallbackLabel: m.drive_browser_shared_with_me(),
    },
    messages: {
      badge:
        'bg-[#B8E9D0]/55 text-[#005A24] border-[#007E33]/25 dark:bg-[#B8E9D0]/16 dark:text-[#B8E9D0] dark:border-[#B8E9D0]/35',
      tile: 'bg-[#B8E9D0]/60 text-[#005A24] dark:bg-[#B8E9D0]/20 dark:text-[#B8E9D0]',
      tileRing: 'ring-1 ring-inset ring-[#007E33]/35 dark:ring-[#B8E9D0]/40',
      pillActive:
        'border-[#007E33]/45 bg-[#B8E9D0]/70 text-[#005A24] dark:border-[#B8E9D0]/50 dark:bg-[#B8E9D0]/25 dark:text-[#B8E9D0]',
      dot: 'bg-[#007E33] dark:bg-[#B8E9D0]',
      icon: MessageSquareIcon,
      fallbackLabel: m.drive_browser_messages(),
    },
    source: {
      badge:
        'bg-[#FFC107]/25 text-[#7A3200] border-[#FF4632]/30 dark:bg-[#FFC107]/16 dark:text-[#FFD65C] dark:border-[#FF4632]/40',
      tile: 'bg-[#FFC107]/25 text-[#7A3200] dark:bg-[#FFC107]/20 dark:text-[#FFD65C]',
      tileRing: 'ring-1 ring-inset ring-[#FF4632]/35 dark:ring-[#FFD65C]/40',
      pillActive:
        'border-[#FF4632]/45 bg-[#FFC107]/35 text-[#7A3200] dark:border-[#FF4632]/50 dark:bg-[#FFC107]/25 dark:text-[#FFD65C]',
      dot: 'bg-[#FF4632] dark:bg-[#FFD65C]',
      icon: FolderLockIcon,
      fallbackLabel: m.drive_browser_source(),
    },
  }
  function tileClass(item: Listed, kind: DriveItemKind): string {
    if (!item.origin) return TILE[kind]
    const style = ORIGIN_STYLE[item.origin]
    return kind === 'folder' ? style.tile : `${TILE[kind]} ${style.tileRing}`
  }
  const KIND_LABEL: Record<DriveItemKind, string> = {
    folder: m.drive_browser_kind_folder(),
    document: m.drive_browser_kind_document(),
    table: m.drive_browser_kind_table(),
    image: m.drive_browser_kind_image(),
    pdf: m.drive_browser_kind_pdf(),
    word: m.drive_browser_kind_word(),
    slides: m.drive_browser_kind_slides(),
    sheet: m.drive_browser_kind_spreadsheet(),
    file: m.drive_browser_kind_file(),
  }

  const descOf = (item: DriveItem): ItemDescription | undefined =>
    describe[`${item.type}:${item.id}`]
  const fullWhen = (d: string | Date) =>
    new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const whenOf = (item: DriveItem) =>
    trashView && item.trashedAt ? item.trashedAt : item.updatedAt
  /** Search results mark what is archived (itself or with its folder); listings never show archived items. */
  const archivedMark = (item: DriveItem) =>
    !trashView && (item.inArchive === true || !!item.archivedAt)
  const toolbarBtn =
    'inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-sm hover:bg-muted disabled:opacity-50'
</script>

{#snippet dated(d: NonNullable<DriveItem['dated']>)}
  {@const label = datedLabel(d)}
  <span class="whitespace-nowrap" title={label.full} data-testid="drive-dated"
    ><time datetime={new Date(d.at).toISOString()}>{label.month}</time>
    <span class="text-xs text-muted-foreground">{label.kind}</span></span
  >
{/snippet}

{#snippet dropBadge(item: Listed)}
  <span
    class="inline-flex shrink-0 items-center rounded-full bg-primary px-1.5 py-px text-xs font-medium text-primary-foreground"
    data-testid="drive-drop-target"
    data-name={item.name}>{draggedItem ? m.drive_browser_move_here() : m.drive_browser_upload_here()}</span
  >
{/snippet}

{#snippet originBadge(item: Listed)}
  {#if item.origin}
    {@const style = ORIGIN_STYLE[item.origin]}
    {@const OriginIcon = style.icon}
    {@const label = item.originLabel ?? style.fallbackLabel}
    <span
      class="inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-xs font-medium {style.badge}"
      title={label}
      data-testid="drive-origin-badge"
      data-origin={item.origin}
    >
      <OriginIcon class="size-3 shrink-0" aria-hidden="true" />
      <span class="drive-badge-label">{label}</span>
    </span>
  {/if}
{/snippet}

<section
  class="relative flex min-h-0 flex-1 flex-col"
  data-testid="drive-browser"
  ondragenter={onDragEnter}
  ondragover={onDragOver}
  ondragleave={onDragLeave}
  ondrop={onDrop}
  bind:this={listEl}
  aria-label={m.drive_browser_region()}
>
  <header
    class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 sm:px-6"
    data-testid="drive-toolbar"
  >
    {#if !trashView}
      <nav
        aria-label={m.drive_browser_path_label()}
        class="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-1 text-base sm:basis-auto"
        data-testid="drive-path"
      >
        <a
          href={root.href}
          class={path.length === 0
            ? 'font-semibold text-foreground'
            : 'text-muted-foreground hover:text-foreground'}
          data-testid="drive-path-root">{root.label}</a
        >
        {#each path as crumb (crumb.id)}
          <span class="text-muted-foreground" aria-hidden="true">/</span>
          <a
            href={folderHref(crumb.id)}
            data-drop-crumb={crumb.id !== folderId ? crumb.id : undefined}
            data-testid="drive-path-crumb"
            class="{crumb.id === folderId
              ? 'font-semibold text-foreground'
              : 'text-muted-foreground hover:text-foreground'} {dropFolder?.id === crumb.id
              ? 'rounded bg-primary/10 px-1 text-foreground ring-2 ring-primary'
              : ''}">{crumb.name}</a
          >
        {/each}
      </nav>
    {:else}
      <h2 class="min-w-0 flex-1 basis-full text-base font-semibold sm:basis-auto">{m.drive_browser_trash()}</h2>
    {/if}

    {#if showToolbar}
      <form class="relative basis-full sm:basis-auto" onsubmit={submitSearch} role="search">
        <SearchIcon
          class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          class="h-8 w-full rounded-md border border-input bg-background pr-2 pl-8 text-sm outline-none focus-visible:ring-2 -ring sm:w-60"
          placeholder={m.drive_browser_search_placeholder()}
          bind:value={search}
          aria-label={m.drive_browser_search_label()}
          data-testid="drive-search"
        />
      </form>
      {#if canEdit}
        <button
          type="button"
          class={toolbarBtn}
          onclick={newFolder}
          data-testid="drive-new-folder-button"
        >
          <FolderPlusIcon class="size-4" aria-hidden="true" />
          <span class="hidden lg:inline">{m.drive_browser_new_folder()}</span>
        </button>
        <!-- Upload: the button itself picks files (several at once); ▾ also offers a whole folder. -->
        <div class="relative flex" role="group" aria-label={m.drive_upload()} data-testid="drive-upload-group">
          <button
            type="button"
            class="{toolbarBtn} rounded-r-none"
            onclick={pickFiles}
            aria-label={m.drive_upload_files()}
            title={m.drive_upload_files()}
            data-testid="drive-upload"
          >
            <UploadIcon class="size-4" aria-hidden="true" />
            <span>{m.drive_upload()}</span>
          </button>
          <button
            type="button"
            class="{toolbarBtn} -ml-px rounded-l-none px-1.5"
            onclick={() => (uploadMenuOpen = !uploadMenuOpen)}
            aria-expanded={uploadMenuOpen}
            aria-haspopup="menu"
            aria-label={m.drive_upload_more()}
            title={m.drive_upload_more()}
            data-testid="drive-upload-more"
          >
            <ChevronDownIcon class="size-4" aria-hidden="true" />
          </button>
          {#if uploadMenuOpen}
            <div
              class="absolute top-full right-0 z-20 mt-1 flex w-56 flex-col rounded-md border bg-popover p-1 text-sm shadow-md"
              role="menu"
              data-testid="drive-upload-menu"
            >
              <button
                class="flex items-center gap-2 rounded px-3 py-2 text-left hover:bg-muted"
                role="menuitem"
                onclick={pickFiles}
                data-testid="drive-upload-files"
              >
                <UploadIcon class="size-4 text-muted-foreground" aria-hidden="true" />
                {m.drive_upload_menu_files()}
              </button>
              <button
                class="flex items-center gap-2 rounded px-3 py-2 text-left hover:bg-muted"
                role="menuitem"
                onclick={pickFolder}
                title={m.drive_upload_folder_hint()}
                aria-label={m.drive_upload_menu_folder()}
                aria-describedby="drive-upload-folders-hint"
                data-testid="drive-upload-folder"
              >
                <FolderUpIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="flex flex-col">
                  {m.drive_upload_menu_folder()}
                  <span id="drive-upload-folders-hint" class="text-xs text-muted-foreground"
                    >{m.drive_upload_folders_hint()}</span
                  >
                </span>
              </button>
            </div>
          {/if}
        </div>
        <div class="relative">
          <Button
            size="sm"
            class="h-8 gap-1"
            onclick={() => (newMenuOpen = !newMenuOpen)}
            aria-expanded={newMenuOpen}
            aria-haspopup="menu"
            data-testid="drive-new"
          >
            <PlusIcon class="size-4" aria-hidden="true" /> {m.drive_browser_new()}
          </Button>
          {#if newMenuOpen}
            <div
              class="absolute right-0 z-20 mt-1 flex w-52 flex-col rounded-md border bg-popover p-1 text-sm shadow-md"
              role="menu"
              data-testid="drive-new-menu"
            >
              <button
                class="flex items-center gap-2 rounded px-3 py-2 text-left hover:bg-muted"
                role="menuitem"
                onclick={newFolder}
                data-testid="drive-new-folder"
              >
                <FolderIcon class="size-4 text-muted-foreground" aria-hidden="true" /> {m.drive_browser_new_menu_folder()}
              </button>
              <button
                class="flex items-center gap-2 rounded px-3 py-2 text-left hover:bg-muted"
                role="menuitem"
                onclick={() => newDocument('md')}
                data-testid="drive-new-document"
              >
                <FileTextIcon class="size-4 text-muted-foreground" aria-hidden="true" /> {m.drive_browser_new_menu_document()}
              </button>
              <button
                class="flex items-center gap-2 rounded px-3 py-2 text-left hover:bg-muted"
                role="menuitem"
                onclick={() => newDocument('csv')}
                data-testid="drive-new-table"
              >
                <SheetIcon class="size-4 text-muted-foreground" aria-hidden="true" /> {m.drive_browser_new_menu_table()}
              </button>
              <button
                class="flex items-center gap-2 rounded px-3 py-2 text-left hover:bg-muted"
                role="menuitem"
                onclick={() => newDocument('xlsx')}
                data-testid="drive-new-spreadsheet"
              >
                <SheetIcon class="size-4 text-muted-foreground" aria-hidden="true" />
                {m.drive_new_spreadsheet()}
              </button>
            </div>
          {/if}
        </div>
      {/if}
    {/if}
    <div
      class="flex items-center rounded-md border border-border p-0.5"
      role="group"
      aria-label={m.drive_browser_view()}
    >
      <button
        type="button"
        class="inline-flex size-7 items-center justify-center rounded {view === 'list'
          ? 'bg-muted text-foreground'
          : 'text-muted-foreground hover:text-foreground'}"
        aria-pressed={view === 'list'}
        aria-label={m.drive_browser_view_list()}
        title={m.drive_browser_view_list()}
        onclick={() => setView('list')}
        data-testid="drive-view-list"
      >
        <ListIcon class="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="inline-flex size-7 items-center justify-center rounded {view === 'grid'
          ? 'bg-muted text-foreground'
          : 'text-muted-foreground hover:text-foreground'}"
        aria-pressed={view === 'grid'}
        aria-label={m.drive_browser_view_grid()}
        title={m.drive_browser_view_grid()}
        onclick={() => setView('grid')}
        data-testid="drive-view-grid"
      >
        <LayoutGridIcon class="size-4" aria-hidden="true" />
      </button>
    </div>
  </header>

  {#if hasOverviewOrigins}
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/15 px-4 py-2.5 sm:px-6"
      data-testid="drive-filter-bar"
    >
      <div
        class="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={m.drive_browser_filter_origin()}
        data-testid="drive-origin-filters"
      >
        {#each originPills as pill (pill.key)}
          {@const active = activeOrigin === pill.key}
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors {active
              ? pill.kind === 'all'
                ? 'border-primary bg-primary text-primary-foreground'
                : ORIGIN_STYLE[pill.kind].pillActive
              : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'}"
            aria-pressed={active}
            data-testid={pill.testid}
            data-origin={pill.kind === 'all' ? undefined : pill.kind}
            onclick={() => selectOrigin(pill.key)}
          >
            {#if pill.kind !== 'all'}
              <span
                class="size-2 shrink-0 rounded-full {active
                  ? 'bg-current'
                  : ORIGIN_STYLE[pill.kind].dot}"
                aria-hidden="true"
              ></span>
            {/if}
            <span>{pill.label}</span>
            <span class="tabular-nums opacity-75">{pill.count}</span>
          </button>
        {/each}
      </div>
      <div class="flex items-center gap-2">
        <div
          class="flex items-center rounded-full border border-border bg-background p-0.5"
          role="group"
          aria-label={m.drive_browser_filter_type()}
          data-testid="drive-type-filter"
        >
          {#each KIND_FILTERS as kindOpt (kindOpt.id)}
            <button
              type="button"
              class="rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors {kindFilter ===
              kindOpt.id
                ? 'bg-muted text-foreground'
                : 'text-muted-foreground hover:text-foreground'}"
              aria-pressed={kindFilter === kindOpt.id}
              data-testid="drive-type-{kindOpt.id}"
              onclick={() => selectKind(kindOpt.id)}
            >
              {kindOpt.label}
            </button>
          {/each}
        </div>
        <span class="text-xs text-muted-foreground tabular-nums" data-testid="drive-visible-count">
          {isFiltered
            ? listed.length === 1
              ? m.drive_browser_count_filtered_one({ shown: shown.length, total: listed.length })
              : m.drive_browser_count_filtered_many({ shown: shown.length, total: listed.length })
            : shown.length === 1
              ? m.drive_browser_count_one({ count: shown.length })
              : m.drive_browser_count_many({ count: shown.length })}
        </span>
      </div>
    </div>
  {/if}

  <div class="flex flex-col gap-2 px-4 pt-3 empty:hidden sm:px-6">
    {#if note}
      <p class="text-sm text-muted-foreground" data-testid="drive-note">{note}</p>
    {/if}
    {#if error}
      <ErrorNotice
        class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2"
        testid="drive-error"
        error={error.error}
        agent={error.agent}
        attempted={folderId ? m.drive_browser_attempted_folder({ folder: folderId }) : m.drive_browser_attempted_top()}
      />
    {/if}
    {#if bulkFailed?.failed}
      <ErrorNotice
        class="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2"
        testid="drive-bulk-failures"
        error={bulkFailed.failed.heading}
        attempted={m.drive_bulk_attempted()}
      >
        {#if bulkFailed.failed.rows.length > 0}
          <ul class="max-h-48 list-disc overflow-y-auto pl-5 text-red-600 dark:text-destructive">
            {#each bulkFailed.failed.rows as row (row.key)}
              <li data-testid="drive-bulk-failure">
                <span class="font-medium">{row.name}</span> — {row.reason}
              </li>
            {/each}
          </ul>
        {/if}
        {#if bulkFailed.stopped}
          <p data-testid="drive-bulk-stopped">{bulkFailed.stopped}</p>
        {/if}
      </ErrorNotice>
    {/if}
    {#if notice}
      <p
        class="rounded-md border px-3 py-2 text-sm text-muted-foreground"
        role="status"
        data-testid="drive-notice"
      >
        {notice}
      </p>
    {/if}
    {#if results}
      <p class="text-sm text-muted-foreground" data-testid="drive-search-summary">
        {results.length === 1
          ? m.drive_browser_results_one({ count: results.length, query })
          : m.drive_browser_results_many({ count: results.length, query })} ·
        <a href={hereHref()} class="underline-offset-2 hover:underline">{m.drive_browser_results_clear()}</a>
      </p>
    {/if}
  </div>

  {#if selectedItems.length > 0}
    <div class="px-4 pt-2 sm:px-6">
      <SelectionBar
        items={selectedItems}
        actions={selectActions}
        page={pageState}
        {busy}
        ontoggleall={onToggleAll}
        onclear={clearSelection}
        onrun={runSelected}
      />
    </div>
  {/if}

  <div class="drive-scroll min-h-0 flex-1 pb-10" data-testid="drive-dropzone">
    {#if shown.length === 0}
      <div
        class="flex flex-col items-center gap-3 px-4 py-20 text-center"
        data-testid="drive-empty"
      >
        <div class="flex size-14 items-center justify-center rounded-2xl bg-muted">
          {#if trashView}
            <FileIcon class="size-6 text-muted-foreground" aria-hidden="true" />
          {:else if root.href === '/drive/shared'}
            <UsersIcon class="size-6 text-muted-foreground" aria-hidden="true" />
          {:else}
            <FolderIcon class="size-6 text-muted-foreground" aria-hidden="true" />
          {/if}
        </div>
        <p class="text-sm font-medium">
          {#if results}
            {m.drive_browser_no_match_name()}
          {:else if isFiltered && listed.length > 0}
            {activeOrigin === 'mine' && kindFilter === 'all'
              ? m.drive_browser_my_drive_empty()
              : m.drive_browser_no_match_filter()}
          {:else}
            {emptyText}
          {/if}
        </p>
        {#if !results && isFiltered && listed.length > 0}
          <Button
            size="sm"
            variant="outline"
            onclick={resetFilters}
            data-testid="drive-filter-reset"
          >
            {m.drive_browser_show_all()}
          </Button>
        {:else if !results && emptyHint}
          <p class="max-w-sm text-sm text-muted-foreground">{emptyHint}</p>
        {/if}
        {#if !results && dropEnabled && (!isFiltered || activeOrigin === 'mine')}
          <p class="text-sm text-muted-foreground">{m.drive_browser_drop_or()}</p>
          <div class="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onclick={newFolder}
              data-testid="drive-empty-new-folder"
            >
              <FolderPlusIcon class="size-4" aria-hidden="true" /> {m.drive_browser_new_folder()}
            </Button>
            <Button
              size="sm"
              onclick={pickFiles}
              data-testid="drive-empty-upload"
            >
              <UploadIcon class="size-4" aria-hidden="true" /> {m.drive_upload_files()}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onclick={pickFolder}
              title={m.drive_upload_folder_hint()}
              data-testid="drive-empty-upload-folder"
            >
              <FolderUpIcon class="size-4" aria-hidden="true" /> {m.drive_browser_upload_folder()}
            </Button>
          </div>
        {/if}
      </div>
    {:else if view === 'list'}
      <!-- Optional columns follow the list's own width (container queries), not the window's:
           beside the nav and the Drive sections a 1280px window leaves ~800px, and fixed
           columns sized for the window squeezed the name to nothing. The name keeps ≥ ~14rem. -->
      <!-- Phones and narrow panes (wish 730c7a46): a normal table that scrolls sideways inside this
           listing (the drop zone scrolls), never squeezing the name; the checkbox and the name stay
           put while it scrolls (scoped styles below). -->
      <div class="drive-list-frame px-2 @container sm:px-4">
        <table class="drive-table w-full table-fixed text-sm" data-testid="drive-list">
          <thead class="sticky top-0 z-10 bg-background text-left text-xs text-muted-foreground">
            <tr class="border-b border-border">
              <th scope="col" class="drive-sticky drive-sticky-check w-10 py-2 pr-1 pl-3">
                <input
                  type="checkbox"
                  class="size-4 align-middle accent-primary"
                  checked={pageState === 'all'}
                  indeterminate={pageState === 'some'}
                  aria-label={m.drive_select_page()}
                  data-testid="drive-select-page"
                  onclick={onToggleAll}
                />
              </th>
              <SortableHead label={m.drive_browser_col_name()} sortKey="name" {sort} class="drive-sticky drive-sticky-name px-3 py-2" onsort={sortBy} />
              <SortableHead
                label={m.drive_browser_col_owner()}
                sortKey="owner"
                {sort}
                class="hidden w-48 px-3 py-2 @5xl:table-cell"
                onsort={sortBy}
              />
              <SortableHead
                label={trashView ? m.drive_browser_col_trashed() : m.drive_browser_col_modified()}
                sortKey="when"
                {sort}
                class="w-32 px-3 py-2"
                onsort={sortBy}
              />
              <SortableHead
                label={m.drive_browser_col_from()}
                sortKey="from"
                {sort}
                class="hidden w-36 px-3 py-2 @4xl:table-cell"
                onsort={sortBy}
              />
              <SortableHead
                label={m.drive_browser_col_size()}
                sortKey="size"
                {sort}
                class="w-24 px-3 py-2"
                onsort={sortBy}
              />
              <th class="w-52 px-3 py-2"><span class="sr-only">{m.drive_browser_col_actions()}</span></th>
            </tr>
          </thead>
          <tbody>
            {#each visible as item (item.type + item.id)}
              {@const kind = driveItemKind(item)}
              {@const Icon = ICONS[kind]}
              {@const thumb = hasThumbnail(item) && !trashView}
              {@const desc = descOf(item)}
              {@const picked = selection.keys.has(selKey(item))}
              {@const here = hereOn(item)}
              <tr
                class="group border-b border-border/60 last:border-0 hover:bg-muted/50 {dropFolder?.id ===
                item.id
                  ? 'bg-primary/10 outline-2 -outline-offset-2 outline-primary'
                  : ''} {picked ? 'bg-primary/5' : ''}"
                data-testid="drive-row"
                data-sel-key={selKey(item)}
                data-selected={picked ? 'true' : undefined}
                data-name={item.name}
                data-type={item.type}
                data-origin={item.origin}
                data-drop-folder={takesDrops(item) ? item.id : undefined}
                draggable={draggable(item) ? 'true' : undefined}
                ondragstart={(e) => draggable(item) && onRowDragStart(e, item)}
                ondragend={onRowDragEnd}
              >
                <td class="drive-sticky drive-sticky-check py-2 pr-1 pl-3">
                  <input
                    type="checkbox"
                    class="size-4 align-middle accent-primary"
                    checked={picked}
                    aria-label={m.drive_select_row({ name: item.name })}
                    data-testid="drive-select"
                    onclick={(e) => onCheck(e, item)}
                  />
                </td>
                <td class="drive-sticky drive-sticky-name px-3 py-2">
                  <span class="flex min-w-0 items-center gap-2.5">
                    <span
                      class="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md {thumb
                        ? 'bg-muted/40'
                        : tileClass(item, kind)}"
                      title={KIND_LABEL[kind]}
                    >
                      {#if thumb}
                        <img
                          src={contentHref(item)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          class="size-full object-cover"
                          data-testid="drive-list-thumb"
                        />
                      {:else}
                        <Icon class="size-4" aria-hidden="true" />
                      {/if}
                    </span>
                    <span class="sr-only">{KIND_LABEL[kind]}:</span>
                    {#if trashView}
                      <span class="truncate">{item.name}</span>
                    {:else}
                      <a
                        class="truncate font-medium hover:underline"
                        href={openHref(item)}
                        data-testid="drive-open">{item.name}</a
                      >
                    {/if}
                    {#if dropFolder?.id === item.id}
                      {@render dropBadge(item)}
                    {/if}
                    {@render originBadge(item)}
                    {#if desc?.readOnlyFrom}
                      <span
                        class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-xs text-muted-foreground"
                        title={m.drive_browser_readonly_hint({ source: desc.readOnlyFrom })}
                        data-testid="drive-readonly-badge"
                      >
                        <LockIcon class="size-3" aria-hidden="true" />
                        <span class="drive-badge-label"
                          >{item.origin === 'source' && item.originLabel === desc.readOnlyFrom
                            ? m.drive_browser_readonly()
                            : m.drive_browser_readonly_from({ source: desc.readOnlyFrom })}</span
                        >
                      </span>
                    {/if}
                    {#if desc?.shared}
                      <span
                        class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-xs text-muted-foreground"
                        title={m.drive_browser_shared_hint()}
                        data-testid="drive-shared-badge"
                      >
                        <UsersIcon class="size-3" aria-hidden="true" />
                        <span class="drive-badge-label">{m.drive_browser_shared()}</span>
                      </span>
                    {/if}
                    {#if archivedMark(item)}
                      <span
                        class="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-xs text-muted-foreground"
                        title={item.archivedAt ? m.drive_browser_archived() : m.drive_browser_in_archived_folder()}
                        data-testid="drive-archived-badge"
                      >
                        <ArchiveIcon class="size-3" aria-hidden="true" />
                        <span class="drive-badge-label">{m.drive_browser_archived()}</span>
                      </span>
                    {/if}
                    {#if here.length > 0}
                      <PresenceStack
                        people={here}
                        title={m.drive_browser_open_now()}
                        onItem
                        side="bottom"
                        class="ml-auto"
                        testid="drive-row-presence"
                      />
                    {/if}
                  </span>
                </td>
                <td class="hidden px-3 py-2 @5xl:table-cell">
                  {#if desc?.ownerName}
                    <span class="flex min-w-0 items-center gap-2" data-testid="drive-owner">
                      <span
                        class="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-foreground/80"
                        aria-hidden="true">{initialsOf(desc.ownerName)}</span
                      >
                      <span class="truncate text-muted-foreground">{desc.ownerName}</span>
                    </span>
                  {:else}
                    <span class="text-muted-foreground">—</span>
                  {/if}
                </td>
                <td class="px-3 py-2 text-muted-foreground">
                  <time
                    datetime={new Date(whenOf(item)).toISOString()}
                    title={fullWhen(whenOf(item))}>{shortWhen(whenOf(item))}</time
                  >
                </td>
                <td class="hidden px-3 py-2 text-muted-foreground @4xl:table-cell">
                  {#if item.dated}
                    {@render dated(item.dated)}
                  {:else}
                    —
                  {/if}
                </td>
                <td class="px-3 py-2 text-muted-foreground tabular-nums"
                  >{item.type === 'file' ? formatSize(item.size) : '—'}</td
                >
                <td class="px-3 py-1.5 text-right">
                  <span
                    class="inline-flex transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
                  >
                    <DriveItemActions {item} {trashView} {run} />
                  </span>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <ul
        class="grid grid-cols-2 gap-3 px-2 pt-3 sm:grid-cols-3 sm:px-4 lg:grid-cols-4 xl:grid-cols-6"
        data-testid="drive-grid"
      >
        {#each visible as item (item.type + item.id)}
          {@const kind = driveItemKind(item)}
          {@const Icon = ICONS[kind]}
          {@const thumb = hasThumbnail(item) && !trashView}
          {@const textPreview = trashView ? null : textPreviewOf(item)}
          {@const desc = descOf(item)}
          {@const picked = selection.keys.has(selKey(item))}
          {@const here = hereOn(item)}
          <li
            class="group relative flex flex-col overflow-hidden rounded-lg border bg-card transition-shadow hover:shadow-md {dropFolder?.id ===
              item.id || picked
              ? 'border-primary ring-2 ring-primary'
              : 'border-border'}"
            data-testid="drive-row"
            data-sel-key={selKey(item)}
            data-selected={picked ? 'true' : undefined}
            data-name={item.name}
            data-type={item.type}
            data-origin={item.origin}
            data-drop-folder={takesDrops(item) ? item.id : undefined}
            draggable={draggable(item) ? 'true' : undefined}
            ondragstart={(e) => draggable(item) && onRowDragStart(e, item)}
            ondragend={onRowDragEnd}
          >
            <a
              href={trashView ? undefined : openHref(item)}
              class="flex aspect-[4/3] items-center justify-center overflow-hidden {thumb
                ? 'bg-muted/40'
                : textPreview
                  ? 'border-b border-border/60 bg-background'
                  : tileClass(item, kind)}"
              tabindex="-1"
              aria-hidden="true"
            >
              {#if thumb}
                <img
                  src={contentHref(item)}
                  alt=""
                  loading="lazy"
                  class="size-full object-cover"
                  data-testid="drive-thumb"
                />
              {:else if textPreview}
                <DriveTextPreview fileId={item.id} mode={textPreview}>
                  {#snippet fallback()}
                    <Icon class="size-10 opacity-80" />
                  {/snippet}
                </DriveTextPreview>
              {:else}
                <Icon class="size-10 opacity-80" />
              {/if}
            </a>
            <div class="flex min-w-0 items-center gap-2 px-3 py-2">
              <span class="sr-only">{KIND_LABEL[kind]}:</span>
              {#if trashView}
                <span class="truncate text-sm">{item.name}</span>
              {:else}
                <a
                  class="truncate text-sm font-medium hover:underline"
                  href={openHref(item)}
                  data-testid="drive-open">{item.name}</a
                >
              {/if}
              {#if dropFolder?.id === item.id}
                {@render dropBadge(item)}
              {/if}
              {#if desc?.readOnlyFrom}
                <LockIcon
                  class="size-3.5 shrink-0 text-muted-foreground"
                  aria-label={m.drive_browser_readonly_from({ source: desc.readOnlyFrom })}
                  data-testid="drive-readonly-badge"
                />
              {/if}
              {#if desc?.shared}
                <UsersIcon
                  class="size-3.5 shrink-0 text-muted-foreground"
                  aria-label={m.drive_browser_shared_hint()}
                  data-testid="drive-shared-badge"
                />
              {/if}
              {#if archivedMark(item)}
                <ArchiveIcon
                  class="size-3.5 shrink-0 text-muted-foreground"
                  aria-label={m.drive_browser_archived()}
                  data-testid="drive-archived-badge"
                />
              {/if}
              {#if here.length > 0}
                <PresenceStack
                  people={here}
                  title={m.drive_browser_open_now()}
                  onItem
                  max={2}
                  side="bottom"
                  class="ml-auto"
                  testid="drive-row-presence"
                />
              {/if}
            </div>
            {#if item.origin}
              <div class="flex flex-wrap items-center gap-1.5 px-3 pb-1.5">
                {@render originBadge(item)}
              </div>
            {/if}
            <div
              class="flex items-center justify-between gap-2 px-3 pb-2 text-xs text-muted-foreground"
            >
              <span class="truncate"
                >{shortWhen(whenOf(item))}{item.type === 'file'
                  ? ` · ${formatSize(item.size)}`
                  : ''}</span
              >
              {#if item.dated}
                <span class="shrink-0">{@render dated(item.dated)}</span>
              {/if}
            </div>
            <div
              class="absolute top-1.5 right-1.5 rounded-md bg-background/90 shadow-sm transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
            >
              <DriveItemActions {item} {trashView} {run} />
            </div>
            <span
              class="absolute top-1.5 left-1.5 flex size-7 items-center justify-center rounded-md bg-background/90 shadow-sm transition-opacity {picked ||
              selectedItems.length > 0
                ? ''
                : 'md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100'}"
            >
              <input
                type="checkbox"
                class="size-4 accent-primary"
                checked={picked}
                aria-label={m.drive_select_row({ name: item.name })}
                data-testid="drive-select"
                onclick={(e) => onCheck(e, item)}
              />
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if pageCount > 1}
    <nav
      class="flex flex-wrap items-center justify-center gap-3 border-t border-border px-4 py-2 text-sm"
      aria-label={m.drive_browser_pages_label()}
      data-testid="drive-pages"
    >
      <button
        type="button"
        class="rounded-md border border-border px-2.5 py-1 hover:bg-muted disabled:opacity-50"
        disabled={currentPage === 1}
        onclick={previousPage}
        data-testid="drive-page-previous">{m.drive_browser_previous()}</button
      >
      <span class="text-muted-foreground tabular-nums" data-testid="drive-page-summary"
        >{m.drive_browser_page_summary({
          from: (firstShown + 1).toLocaleString('en-US'),
          to: Math.min(firstShown + PAGE_SIZE, shown.length).toLocaleString('en-US'),
          total: shown.length.toLocaleString('en-US'),
        })}</span
      >
      <button
        type="button"
        class="rounded-md border border-border px-2.5 py-1 hover:bg-muted disabled:opacity-50"
        disabled={currentPage === pageCount}
        onclick={nextPage}
        data-testid="drive-page-next">{m.drive_browser_next()}</button
      >
    </nav>
  {/if}

  {#if dragging && !draggedItem}
    <div
      class="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-primary/5 backdrop-blur-[1px]"
      data-testid="drive-drop-overlay"
    >
      <UploadIcon class="size-8 text-primary" aria-hidden="true" />
      <p class="text-sm font-medium">{m.drive_drop_to({ place: dropDestination })}</p>
      <p class="text-[13px] text-muted-foreground">{m.drive_drop_hint()}</p>
    </div>
  {/if}
  {#if canEdit && !trashView}
    <!-- The pickers behind Upload (files, several at once) and Upload ▾ Folder… (a whole folder). -->
    <input
      bind:this={fileInput}
      type="file"
      multiple
      class="hidden"
      tabindex="-1"
      aria-hidden="true"
      data-testid="drive-upload-input"
      onchange={(e) => uploadPicked(e.currentTarget)}
    />
    <input
      bind:this={folderInput}
      type="file"
      webkitdirectory
      class="hidden"
      tabindex="-1"
      aria-hidden="true"
      data-testid="drive-upload-folder-input"
      onchange={(e) => uploadPicked(e.currentTarget)}
    />
  {/if}
</section>

{#if uploads}
  <UploadTray snapshot={ups} manager={uploads} onaddfolder={dropEnabled ? pickFolder : undefined} />
{/if}

{#if ups.question && uploads}
  {@const q = ups.question}
  {@const manager = uploads}
  {#key q.jobId}
    <UploadConflictDialog conflict={q} onanswer={(d) => manager.answer(q.jobId, d)} />
  {/key}
{/if}

{#if nameDialog}
  <NameDialog {...nameDialog} onclose={() => (nameDialog = null)} />
{/if}

<style>
  /*
   * The list as a normal table on phones and in narrow panes (wish 730c7a46): it keeps a width
   * where the name has room (the drop zone around it scrolls sideways), and while it is wider than
   * the listing the checkbox and the name stay at the left edge and the badges show as icons.
   * Sticky cells need a background of their own: the row's tints mixed onto the page's.
   */
  /* The listing's one scroller, both ways: the shell's side-swipe leaves a swipe it can still scroll to it. */
  .drive-scroll {
    overflow: auto;
  }
  .drive-list-frame {
    container: drive-list / inline-size;
  }
  .drive-table {
    min-width: 44rem;
  }
  /* :global: the Name header is the shared SortableHead's own <th>. */
  @container drive-list (max-width: 44rem) {
    .drive-table :global(.drive-sticky) {
      position: sticky;
      z-index: 1;
      background-color: var(--background);
    }
    .drive-table :global(.drive-sticky-check) {
      left: 0;
    }
    .drive-table :global(.drive-sticky-name) {
      left: 2.5rem;
    }
    /* The name keeps 14rem; what is right of it scrolls past. */
    .drive-table :global(th.drive-sticky-name) {
      width: 14rem;
    }
    /* Badges shrink to their icon (and colour): the label stays for screen readers. */
    .drive-badge-label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .drive-table :global(tr:hover > .drive-sticky) {
      background-color: color-mix(in oklab, var(--muted) 50%, var(--background));
    }
    .drive-table :global(tr[data-selected] > .drive-sticky) {
      background-color: color-mix(in oklab, var(--primary) 5%, var(--background));
    }
  }
</style>
