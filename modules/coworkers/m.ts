import type { Locale } from 'eigen-sdk/official'
import { uiLocale } from 'eigen-sdk/official/ui/locale'
import { coworkersMessages, type CoworkersMessageKey } from './messages'

/**
 * Co-workers' strings with the core's call shape (`m.coworkers_new_button()`, `m.coworkers_run_cost({ amount })`):
 * in the given language, else the page's UI language (read at every call, so a language switch shows at the
 * next render). The catalog is the module's own (./messages.ts), never the core's. Plain `.ts` (no Svelte kit).
 */
export type CoworkersMessage = (params?: Record<string, string | number>, options?: { locale?: Locale }) => string

export const m = Object.fromEntries(
  coworkersMessages.keys.map((key) => [key, ((params, options) => coworkersMessages.t(key, options?.locale ?? uiLocale(), params)) as CoworkersMessage]),
) as { readonly [K in CoworkersMessageKey]: CoworkersMessage }
