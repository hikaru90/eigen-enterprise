/**
 * The desktop sidebar's collapsed state (Contribute ff714496), remembered per
 * browser like the assistant panel's width. Storage is a per-viewer
 * convenience: it may be missing or throw (private mode, blocked site data)
 * and the sidebar then shows expanded.
 */

export const SIDEBAR_COLLAPSED_KEY = 'ee.shell-sidebar-collapsed'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export function readSidebarCollapsed(storage: () => StorageLike): boolean {
  try {
    return storage().getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false // storage unavailable: expanded
  }
}

export function writeSidebarCollapsed(storage: () => StorageLike, collapsed: boolean): void {
  try {
    storage().setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0')
  } catch {
    // storage unavailable: the choice lasts for this page view only
  }
}

/**
 * The sidebar's "Not active" group (owner, 2026-12-20): the modules that are
 * switched off, listed after the active ones. Open or closed is remembered per
 * browser the same way; open until the viewer closes it, so nothing leaves
 * the sidebar unasked.
 */
export const SIDEBAR_INACTIVE_OPEN_KEY = 'ee.shell-sidebar-inactive-open'

export function readInactiveOpen(storage: () => StorageLike): boolean {
  try {
    return storage().getItem(SIDEBAR_INACTIVE_OPEN_KEY) !== '0'
  } catch {
    return true // storage unavailable: open
  }
}

export function writeInactiveOpen(storage: () => StorageLike, open: boolean): void {
  try {
    storage().setItem(SIDEBAR_INACTIVE_OPEN_KEY, open ? '1' : '0')
  } catch {
    // storage unavailable: the choice lasts for this page view only
  }
}

/** ⌘\ / Ctrl+\ — matched on the physical key, so it works on every keyboard layout. */
export function isSidebarToggleKey(event: KeyboardEvent): boolean {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false
  return event.code === 'Backslash' || event.key === '\\'
}
