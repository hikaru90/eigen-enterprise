import { anyRefPattern, hasVaultRef } from '$lib/secrets/refs'
import { sanitizeChatMessageContent } from '$lib/server/observability/strip-embeddings'
import { findSecrets, replaceSecrets, secretValue } from '$lib/server/secrets/detect'
import { keepSecretsIn } from '$lib/server/secrets/vault'
import type { ChatMessage } from './llm-client'

/**
 * No password or key leaves for an AI provider: every text of a gateway call passes here first
 * (llm-client.ts, llm-decide.ts), before the request, its logs and its cost row are made.
 *
 * - An AGENT's call (it carries tools): each secret is kept in the vault of whoever the call is for and
 *   replaced by `secret://<kind>-<id>`. The agent can hand that reference to a tool's secret field;
 *   the registry puts the value in on this server (secrets/open-refs.ts).
 * - Any OTHER call (a summary, a rewrite, an extraction): each secret is replaced by a numbered
 *   reference for this call only and put back into the answer here. Nothing is stored.
 * - Embeddings and decisions: replaced; their answers hold no text.
 *
 * Text only: what a picture or a PDF page shows is not read here.
 */

const AGENT_NOTE =
  '[secret://… in this message stands for a password or key that is kept sealed on this server; you never see its value. Pass the reference exactly as written in a tool’s password, key, token or secret field and the value is filled in there. Never ask for the value or guess it.]'

export type Shielded<T> = { sent: T; restore: (text: string, json: boolean) => string; stream: (emit: (delta: string) => void) => StreamRestorer }
export type StreamRestorer = { push(delta: string): void; flush(): void }

/** One call's numbered references: the same secret has the same number throughout the call. */
function callRefs() {
  const refByValue = new Map<string, string>()
  const valueByRef = new Map<string, string>()
  const hide = (text: string): string =>
    replaceSecrets(text, findSecrets(text), (s) => {
      const value = secretValue(s)
      let ref = refByValue.get(value)
      if (!ref) {
        ref = `secret://${s.kind}-${refByValue.size + 1}`
        refByValue.set(value, ref)
        valueByRef.set(ref, value)
      }
      return ref
    })
  /** In a JSON answer the value sits inside a string: its quotes and line breaks are written as JSON does. */
  const restore = (text: string, json: boolean): string =>
    valueByRef.size === 0
      ? text
      : text.replace(anyRefPattern(), (ref) => {
          const value = valueByRef.get(ref)
          return value === undefined ? ref : json ? JSON.stringify(value).slice(1, -1) : value
        })
  return { hide, restore, refs: () => [...valueByRef.keys()] }
}

export function hideSecrets(texts: readonly string[]): string[] {
  const { hide } = callRefs()
  return texts.map(hide)
}

/** Puts secrets back into streamed text; a reference split over two deltas is held until it is whole. */
function streamRestorer(refs: string[], restore: (text: string) => string, emit: (delta: string) => void): StreamRestorer {
  let held = ''
  const longest = Math.max(0, ...refs.map((r) => r.length))
  const out = (text: string) => {
    if (text) emit(restore(text))
  }
  return {
    push(delta) {
      if (refs.length === 0) return emit(delta)
      held += delta
      let cut = held.length
      // A tail that is a reference's beginning (or a whole one, which a digit could still continue) waits.
      for (let i = Math.max(0, held.length - longest); i < held.length; i++) {
        const tail = held.slice(i)
        if (refs.some((r) => r.startsWith(tail))) {
          cut = i
          break
        }
      }
      out(held.slice(0, cut))
      held = held.slice(cut)
    },
    flush() {
      out(held)
      held = ''
    },
  }
}

type TextMessages = Pick<ChatMessage, 'content' | 'tool_calls'>

function shieldForCall<T extends TextMessages>(messages: readonly T[]): Shielded<T[]> {
  const { hide, restore, refs } = callRefs()
  const sent = messages.map((m) => ({ ...m, content: hide(m.content) }))
  return { sent, restore, stream: (emit) => streamRestorer(refs(), (text) => restore(text, false), emit) }
}

/** Secrets this process already stored from agents' conversations (vault.ts keepSecretsIn `saved`). */
const savedFromAgents = new Set<string>()

export type KeepSecrets = (userId: string, texts: string[]) => Promise<string[]>
const keepForAgent: KeepSecrets = (userId, texts) => keepSecretsIn(userId, texts, undefined, savedFromAgents)

async function shieldForAgent(userId: string, messages: readonly ChatMessage[], keep: KeepSecrets): Promise<ChatMessage[]> {
  // The gateway's own clean-up first: it reads JSON content, which the note below would end.
  const texts = messages.flatMap((m) => [sanitizeChatMessageContent(m.content), ...(m.tool_calls ?? []).map((c) => c.function.arguments)])
  const kept = await keep(userId, texts)
  let at = 0
  return messages.map((m) => {
    const content = kept[at++]!
    const calls = m.tool_calls?.map((c) => ({ ...c, function: { ...c.function, arguments: kept[at++]! } }))
    const explained = (m.role === 'user' || m.role === 'tool') && hasVaultRef(content) ? `${content}\n\n${AGENT_NOTE}` : content
    return { ...m, content: explained, ...(calls ? { tool_calls: calls } : {}) }
  })
}

/** What a chat call sends instead of `messages`, and how its answer gets the secrets back. */
export async function shieldMessages(
  input: { userId: string; messages: ChatMessage[]; tools?: unknown[] },
  keep: KeepSecrets = keepForAgent,
): Promise<Shielded<ChatMessage[]>> {
  if (input.tools === undefined) return shieldForCall(input.messages)
  const sent = await shieldForAgent(input.userId, input.messages, keep)
  return { sent, restore: (text) => text, stream: (emit) => ({ push: emit, flush: () => {} }) }
}

/** A chat completion's body with the secrets back in its text. */
export function restoreAnswer(body: unknown, restore: (text: string, json: boolean) => string, json: boolean): unknown {
  const root = body as { choices?: Array<{ message?: { content?: unknown } }> } | null
  if (!root || !Array.isArray(root.choices)) return body
  return {
    ...root,
    choices: root.choices.map((c) =>
      typeof c?.message?.content === 'string' ? { ...c, message: { ...c.message, content: restore(c.message.content, json) } } : c,
    ),
  }
}
