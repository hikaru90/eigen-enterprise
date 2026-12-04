import { outputLanguageInstruction } from '$lib/server/llm/output-language'
import { WIKI_WRITE_SYSTEM } from './write-system'

/**
 * The one language the whole wiki is written in (live, 2026-12-03: German sources became English
 * pages, because the prompt named no language): the company language (Settings → Members) when
 * set, else the company owner's own. Structure only: settings are read, no text is inspected.
 */
export type WikiLanguageDeps = {
  companyLocale(): Promise<string | null>
  ownerLocale(ownerUserId: string): Promise<string>
}

export async function wikiLanguage(ownerUserId: string, deps: WikiLanguageDeps): Promise<string> {
  return (await deps.companyLocale()) ?? (await deps.ownerLocale(ownerUserId))
}

export const liveWikiLanguageDeps: WikiLanguageDeps = {
  companyLocale: async () => (await import('$lib/server/members/language-db')).dbLanguageStore.getCompany(),
  ownerLocale: async (ownerUserId) => (await import('$lib/server/members/language-db')).memberUiLocale(ownerUserId),
}

/** The writer's system instructions in `language`. */
export function wikiWriteSystem(language: string): string {
  return `${WIKI_WRITE_SYSTEM}\n- Language: ${outputLanguageInstruction(language)} JSON keys, anchors and [[slug]] links stay exactly as given.`
}
