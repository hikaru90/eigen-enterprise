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
// Appended (contribute on the SDK): the popover, Enter-to-send, voice dictation, and the
// `invalidate` / `resolve` island shims.
export * as Popover from '$lib/components/ui/popover'
export { enterSends } from '$lib/components/keys/enter-sends'
export { default as VoiceDictation } from '$lib/voice/voice-dictation.svelte'
export { appendVoiceTranscript } from '$lib/voice/transcribe-voice-clip'
export { invalidate } from '$app/navigation'
export { resolve } from '$app/paths'
