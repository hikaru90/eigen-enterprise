import type { AnyDecisionKind } from '$lib/server/decisions/kind'
import { emailPlatform } from '../service'
import { offeredGrounds, stampOwlTokens, type LibraryGroup } from '../templates/owl/library'
import { OwlAi, type OwlAiDeps } from './ai'
import { mailDesign } from './live'
import type { Ground } from '../templates/owl/sections'

/**
 * The live wiring of the builder's AI: the chat model streamed through the gateway
 * (llmChatCompletionStream) and the decision model (decide(), logged in the decision log), both on
 * the company's AI provider and attributed to whoever asked; the email design read from
 * Marketing mail › Design.
 */

/** Room for a whole email's HTML (the gateway's default budget is for short answers). */
const WRITE_MAX_TOKENS = 16_000

/**
 * A model call reads and logs through `getDb()`. The builder streams its answer, so its calls run after the request
 * has given its handle back: then each call gets one of its own, as the person who asked.
 */
async function asPerson<T>(userId: string, call: () => Promise<T>): Promise<T> {
  const { appDbAsyncLocal, withDbUser } = await import('$lib/server/db')
  if (appDbAsyncLocal.getStore()) return call()
  // The connection is held while the model works, and a call may need a second one: without a limit, ten at once
  // would all wait for each other. Whoever comes later waits here, holding nothing.
  while (running >= MAX_RUNNING) await new Promise<void>((free) => waiting.push(free))
  running++
  try {
    return await withDbUser(userId, () => call())
  } finally {
    running--
    waiting.shift()?.()
  }
}
/** Of the background pool's ten connections (server/db). */
const MAX_RUNNING = 4
let running = 0
const waiting: Array<() => void> = []

export const liveOwlAiDeps: OwlAiDeps = {
  write: async (input) => {
    const [{ llmChatCompletionStream, chatCompletionText }, { onCompanyProvider }] = await Promise.all([
      import('$lib/server/llm/llm-client'),
      import('$lib/server/llm/company-provider'),
    ])
    const body = await onCompanyProvider(() =>
      asPerson(input.userId, () =>
        llmChatCompletionStream({
          userId: input.userId,
          messages: input.messages,
          task: input.task,
          maxTokens: WRITE_MAX_TOKENS,
          ...(input.json ? { responseFormat: 'json_object' as const } : {}),
          ...(input.signal ? { signal: input.signal } : {}),
          onDelta: (delta) => input.onDelta(delta),
        }),
      ),
    )
    return chatCompletionText(body)
  },
  pick: async <I>(kind: AnyDecisionKind, input: I, userId: string) => {
    const [{ decide }, { onCompanyProvider }] = await Promise.all([import('$lib/server/decisions/decide'), import('$lib/server/llm/company-provider')])
    const r = await onCompanyProvider(() => asPerson(userId, () => decide(kind, input, { requestedBy: userId, judge: { none: true } })))
    if (r.outcome !== 'decided') throw new Error(`The decision ${kind.id} gave no answer (${r.outcome}).`)
    return r.choice
  },
  pickMany: async <I>(kind: AnyDecisionKind, inputs: I[], userId: string) => {
    const [{ decideMany }, { onCompanyProvider }] = await Promise.all([import('$lib/server/decisions/decide'), import('$lib/server/llm/company-provider')])
    const answers = await onCompanyProvider(() => asPerson(userId, () => decideMany(kind, inputs.map((input) => ({ input })), { requestedBy: userId, judge: { none: true } })))
    return answers.map((r) => {
      if (r.outcome !== 'decided') throw new Error(`The decision ${kind.id} gave no answer (${r.outcome}).`)
      return r.choice
    })
  },
  design: async () => {
    const d = mailDesign()
    const brand = await emailPlatform().templates.brandEmail()
    const [design, assets, sections] = await Promise.all([d.design(), d.listAssets(), d.listSections()])
    return {
      notes: design.notes,
      tokens: design.tokens,
      assets: assets.filter((a) => a.kind !== 'font').map((a) => ({ id: a.id, kind: a.kind, name: a.name })),
      savedSections: sections.map((s) => ({ id: s.id, name: s.name, description: s.description, html: s.html })),
      brand: brand ? { ...brand.rules, voice: brand.voice } : null,
    }
  },
}

export function liveOwlAi(): OwlAi {
  return new OwlAi(liveOwlAiDeps)
}

/** What the AI composes from: the company's own sections and the designed ones (the plain blocks only fill gaps by hand), and the brand's own email layout. */
export const composeLibrary = (lib: Pick<Awaited<ReturnType<typeof builderLibrary>>, 'shell' | 'saved' | 'starters' | 'layout'>) => ({
  shell: lib.shell,
  library: [...lib.saved, ...lib.starters.filter((s) => s.group !== 'simple')],
  layout: lib.layout,
})

/**
 * Everything the builder can add, in the email design: the library's sections (starters) and the
 * company's saved sections (key = the saved section's id), plus the base layout new emails sit in.
 */
export async function builderLibrary(): Promise<{
  shell: string
  starters: Array<{ key: string; name: string; description: string; html: string; group: LibraryGroup }>
  saved: Array<{ key: string; name: string; description: string; html: string }>
  grounds: Ground[]
  /** The sections of the brand's own email layout, top to bottom; empty without one. */
  layout: string[]
}> {
  const [lib, brand, sections, own] = await Promise.all([emailPlatform().templates.owlLibrary(), emailPlatform().templates.brand(), mailDesign().listSections(), emailPlatform().templates.brandEmail()])
  return {
    layout: (own?.start ?? []).map((s) => s.key),
    shell: lib.shell.html,
    grounds: lib.grounds,
    starters: lib.sections.map((s) => ({ group: s.group, key: s.key, name: s.name, description: s.description, html: s.html })),
    saved: sections.map((s) => ({ key: s.id, name: s.name, description: s.description ?? '', html: stampOwlTokens(s.html, brand.tokens, 'section') })),
  }
}
