import { PUBLISHED_SHELL } from 'eigen-sdk/official/published'
import { m } from '$lib/paraglide/messages.js'

/**
 * Owner-facing one-line blurbs for the module cards and pages (C3b). The
 * manifests' own `description` is written for the agent and for developers
 * ("kernel", "hybrid retrieval", "GTD"); the owner reads these instead. A
 * module without an entry shows its manifest description. The core modules'
 * blurbs are here; each official module's comes from its published shell
 * contribution (contracts/sdk/official/shell.ts; blurb null: the manifest's).
 */
export const CORE_BLURBS: Readonly<Record<string, string>> = {
  get email() {
    return m.module_blurb_email()
  },
  get memory() {
    return m.module_blurb_memory()
  },
  get members() {
    return m.module_blurb_members()
  },
  get assistant() {
    return m.module_blurb_assistant()
  },
  get 'chat-gateway'() {
    return m.module_blurb_chat_gateway()
  },
}

function publishedBlurbs(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const shell of PUBLISHED_SHELL) {
    const blurb: string | null = shell.blurb
    if (blurb === null) continue
    if (Object.hasOwn(CORE_BLURBS, shell.module) || Object.hasOwn(out, shell.module))
      throw new Error(`module blurbs: ${shell.module} is declared twice`)
    out[shell.module] = blurb
  }
  return out
}

const PUBLISHED_BLURBS = publishedBlurbs()

/** The core blurbs are read in the current locale at each call (CORE_BLURBS getters). */
export function ownerModuleBlurb(moduleId: string, fallback: string): string {
  if (Object.hasOwn(CORE_BLURBS, moduleId)) return CORE_BLURBS[moduleId]!
  return PUBLISHED_BLURBS[moduleId] ?? fallback
}
