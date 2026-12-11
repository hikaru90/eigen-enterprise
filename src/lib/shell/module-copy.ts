import { PUBLISHED_SHELL } from '../../../contracts/sdk/official/published'

/**
 * Owner-facing one-line blurbs for the module cards and pages (C3b). The
 * manifests' own `description` is written for the agent and for developers
 * ("kernel", "hybrid retrieval", "GTD"); the owner reads these instead. A
 * module without an entry shows its manifest description. The core modules'
 * blurbs are here; each official module's comes from its published shell
 * contribution (contracts/sdk/official/shell.ts; blurb null: the manifest's).
 */
export const CORE_BLURBS: Record<string, string> = {
  email: "Your company's email: the address you send from and the mail the agent sends for you.",
  memory: 'Tasks, projects and notes you and the agent keep, and a place to capture a thought.',
  members: 'The people in your company, their roles and invites.',
  assistant: 'Ask your company brain from every page, in the top bar and the side panel, and find your conversations.',
  'chat-gateway': 'Talk to the agent from your messaging apps.',
}

function blurbs(): Record<string, string> {
  const out: Record<string, string> = { ...CORE_BLURBS }
  for (const shell of PUBLISHED_SHELL) {
    const blurb: string | null = shell.blurb
    if (blurb === null) continue
    if (Object.hasOwn(out, shell.module)) throw new Error(`module blurbs: ${shell.module} is declared twice`)
    out[shell.module] = blurb
  }
  return out
}

const BLURBS = blurbs()

export function ownerModuleBlurb(moduleId: string, fallback: string): string {
  return BLURBS[moduleId] ?? fallback
}
