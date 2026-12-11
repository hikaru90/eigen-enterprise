/**
 * The official-module UI kit (plan/phase-module-repos.md R1, wave 3b; README.md here): every core
 * component, helper and island shim a module page uses, from one SDK entry, so a module's `.svelte`
 * and route files import the SDK, never `$lib/*` or `$app/*`.
 *
 * Mechanism: these are re-exports of the core's own sources. The module build resolves `$lib/...`
 * for any importer (scripts/module-build/build.mjs `libResolver`), so what a module reaches through
 * the kit is built exactly as before, when it imported the core path itself:
 *  - `$lib/components/**` and `.svelte` files are BUNDLED and compiled with the module's own Svelte
 *    runtime (rules.mjs `isHostSpecifier`), in the server render and in the island;
 *  - `$app/*` / `$env/dynamic/public` map to the island shims (rules.mjs CLIENT_SHIMS, SERVER_SHIMS);
 *  - other `$lib/*` (title, the locale) are host-surface reads on the server and bundled in the island.
 * The host-surface generator follows the module's relative imports into this folder, so a core file
 * reached only through the kit still lands in contracts/host-surface.lock.json.
 *
 * Not in the barrel `../index.ts`: that one is server code with no Svelte in it. Import this as
 * `.../contracts/sdk/official/ui` from `.svelte` files; route server files take their types from
 * `./types`. Adding a component = one re-export line here (and the README table).
 */
export {
  Button,
  buttonVariants,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
} from '$lib/components/ui/button'
export { default as ErrorNotice } from '$lib/components/error-notice.svelte'
export { docTitle } from '$lib/shell/title'
/** The UI language of the page (the core's paraglide locale): pass it to the module's own `messages.t`. */
export { getLocale as uiLocale } from '$lib/paraglide/runtime'
/** Island shims of SvelteKit's `$app/*`, the names the shims support (scripts/module-build/README.md). */
export { enhance } from '$app/forms'
export { page } from '$app/state'
export type * from './types'

// wave 4a (appended): what Settings › Domains uses. The buy / connect / progress panels are core UI
// because the welcome wizard (core onboarding) shows them too; they post to the core's /api/domains.
export { invalidateAll } from '$app/navigation'
export { default as StatusPill } from '$lib/components/page/status-pill.svelte'
export { default as CopyButton } from '$lib/components/email/copy-button.svelte'
export { default as DomainBuy } from '$lib/components/domains/domain-buy.svelte'
export { default as DomainConnect } from '$lib/components/domains/domain-connect.svelte'
export { default as DomainProgress } from '$lib/components/domains/domain-progress.svelte'
export { EMPTY_REGISTRANT } from '$lib/domains/registrant-defaults'
// Appended (repos on the SDK): the page frame and its header pieces, form fields, and `resolve`.
export { default as PageFrame } from '$lib/components/page/page-frame.svelte'
export { default as SectionHeader } from '$lib/components/page/section-header.svelte'
export { Input } from '$lib/components/ui/input'
export { Label } from '$lib/components/ui/label'
// ── appended (contacts on the SDK) ────────────────────────────────────────────────────────────
export { Textarea } from '$lib/components/ui/textarea'
export { default as InfoPopover } from '$lib/components/ui/info-popover.svelte'
/** Sortable table headers and the sort they drive. */
export { default as SortableHead } from '$lib/table/sortable-head.svelte'
export { nextSort, sortRows, type SortState } from '$lib/table/sort'
/** The microphone button (dictation into a text field) and how a transcript joins a draft. */
export { default as VoiceDictation } from '$lib/voice/voice-dictation.svelte'
export { appendVoiceTranscript, VOICE_TRANSCRIBE_URL } from '$lib/voice/transcribe-voice-clip'
/** The one error shape a page shows (`<ErrorNotice>`), read from a form result or a JSON body. */
export { shownErrorOf, type AgentReport, type ShownError } from '$lib/errors/agent-report'
export { deserialize } from '$app/forms'
export { resolve } from '$app/paths'
export { default as PageHeader } from '$lib/components/page/page-header.svelte'
// Appended (contribute on the SDK): the popover, Enter-to-send, voice dictation, and the
// `invalidate` / `resolve` island shims.
export * as Popover from '$lib/components/ui/popover'
export { enterSends } from '$lib/components/keys/enter-sends'
export { invalidate } from '$app/navigation'
// ── appended (brand on the SDK) ──────────────────────────────────────────────────────────────────
// The checkbox and the dialog (Material, Social uploads, the design system view), the class helper and
// its prop types, dictation into a field, and the Company area's header with Brand's tabs (the area nav
// is the core's shell: Brand's tab list and labels stay there). Showcase-only components (alert, badge,
// breadcrumb, card, select, switch, table, tabs) are Brand's own copies, not here (bounded vendoring).
export { Checkbox } from '$lib/components/ui/checkbox'
export * as Dialog from '$lib/components/ui/dialog'
export { dialogSurfaceClass } from '$lib/components/ui/dialog/dialog-content.svelte'
export { cn, type WithElementRef, type WithoutChild, type WithoutChildren, type WithoutChildrenOrChild } from '$lib/utils.js'
export { default as DictationField } from '$lib/voice/dictation-field.svelte'
export { default as CompanyHeader } from '$lib/components/page/company-header.svelte'
export { BRAND_TABS, currentAreaTab, openableTabs, type AreaTab } from '$lib/shell/area-nav'
export { appHref } from '$lib/shell/href'
export { replaceState } from '$app/navigation'
