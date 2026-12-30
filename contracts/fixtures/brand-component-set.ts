/**
 * SNAPSHOT of COMPONENT_SET in hikaru90/ee-mod-brand system/component-set.ts (v1.10.1, same set as v1.7.0 commit 4d3e45d — ids and uses unchanged since v1.5.1, commit 0225b1d; labels became messages in 057a206, ids and uses unchanged since v1.1.0,
 * pinned in modules.lock.json): each entry of the brand's design-system view with the core's shadcn
 * components under src/lib/components/ui/ that render it. It MUST match the brand repo: a brand release
 * that changes its component set changes this snapshot in the same core change that pins it.
 *
 * Kept in the core because the check it feeds (modules/brand-component-set.spec.ts: the set uses
 * only the app's existing shadcn components, no parallel ones) reads the core's src/lib/components/ui,
 * which the brand repo does not have; the bundle does not carry the list (the view's page imports
 * other parts of system/component-set.ts, so COMPONENT_SET is tree-shaken out).
 */
export const BRAND_COMPONENT_SET: ReadonlyArray<{ id: string; uses: readonly string[] }> = [
  { id: 'button', uses: ['button'] },
  { id: 'input', uses: ['input', 'label'] },
  { id: 'textarea', uses: ['textarea', 'label'] },
  { id: 'select', uses: ['select', 'label'] },
  { id: 'checkbox-switch', uses: ['checkbox', 'switch', 'label'] },
  { id: 'card', uses: ['card'] },
  { id: 'badge', uses: ['badge'] },
  { id: 'alert', uses: ['alert'] },
  { id: 'dialog', uses: ['dialog', 'button'] },
  { id: 'tabs', uses: ['tabs'] },
  { id: 'nav', uses: ['button', 'breadcrumb'] },
  { id: 'table', uses: ['table', 'badge'] },
  { id: 'typography', uses: [] },
  { id: 'colors', uses: [] },
  { id: 'radius', uses: [] },
  { id: 'shadow', uses: [] },
]

/** The brand release the snapshot was taken from (modules.lock.json): the spec fails when the pin moves. */
export const BRAND_COMPONENT_SET_VERSION = '1.10.1'
