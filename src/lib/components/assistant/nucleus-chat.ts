import { UNATTRIBUTED_ID } from '$lib/ai-usage/overview'
import { aiTaskLabel } from '$lib/ai-usage/labels'
import { isAiTaskId } from '$lib/ai-usage/tasks'
import { replyCostSchema, type ReplyCost, type ReplyCostPart } from '$lib/ai-usage/usage'
import { approvalActionLabel } from '$lib/chat/approval-copy'
import { CHAT_TOOL_COPY, isBudgetEnd, toolLabel, type BudgetEnd } from '$lib/chat/chat-stream-types'
import type { ChatProgressEvent } from '$lib/chat/consume-chat-ndjson'
import type { PersistedChatMessage } from '$lib/chat/normalize-messages'
import { m } from '$lib/paraglide/messages.js'
import type { ToolStepStatus } from '$lib/tool-steps/summary'
import { storedAttachmentMetas, type AssistantAttachmentMeta } from './attachments'

/**
 * The nucleus transcript model. User and assistant turns are the conversation;
 * harness machinery surfaces only as metadata: subtle tool preview lines and
 * the approval-required card. The harness is visible, but quiet.
 */
export type NucleusConversationTurn = {
  role: 'user' | 'assistant'
  content: string
  failed?: boolean
  /** On a failed turn: render the provider-setup action link (view owns the URL). */
  providerSetup?: true
  /** On a failed turn: AI is off because the company has no credit (or, by contract, no budget) — no error, a choice the owner makes (view owns the URL). */
  aiOff?: 'credit' | 'budget'
  /** The person's own Stop ended the reply (wish c08b7460): a quiet status, not an error. */
  stopped?: true
  /** A member turn's attached files (chips: name, kind, size — the text went to the model). */
  attachments?: AssistantAttachmentMeta[]
  /** A member turn's stored message id (chat_message) — what Edit names; absent until the server accepted it. */
  messageId?: string
  /**
   * A member message sent while the agent still worked on an earlier one: it steers that turn and
   * waits until the agent took it in (the turn's reply came, or a reply of its own).
   */
  steering?: true
  /**
   * An assistant reply's cost — its answer, its tools and the background work it set off —
   * shown as a quiet line under it; read again live while it is "so far" (settled: false).
   */
  usage?: ReplyCost
  /** An assistant reply's stored message id (chat_message): what its cost is read again by. */
  replyMessageId?: string
  /**
   * The reply was its question's last step (the harness set it, metadata.budgetEnd): the chat
   * offers Continue under it while it is the latest reply (wish 8571682b).
   */
  budgetEnd?: BudgetEnd
}

/** One tool the assistant ran (a step in the transcript). */
export type NucleusToolPreviewTurn = {
  role: 'tool_preview'
  /** The tool that ran (an `ee tool run <name>` names <name>). */
  tool: string
  /** Short, truncated, secret-free input summary from the harness (may be null). */
  inputSummary: string | null
  /** Pairs the step with its end event (null: a step stored before steps carried one). */
  stepId: string | null
  /** running → done | failed; stopped: the reply ended before the tool did; null: not recorded. */
  status: ToolStepStatus | null
  /** Short, secret-free summary of what came back (null: none, or not finished). */
  resultSummary: string | null
  /** A failure of the agent's own call (bad input, unknown tool); shown as retried when it went on. */
  correctable?: boolean
}

/** The model's reasoning before a reply (reasoning models only), shown collapsed above it. */
export type NucleusReasoningTurn = {
  role: 'reasoning'
  content: string
}

/** A reasoning step; null when there is no text (never an empty step). */
export function reasoningTurn(text: string): NucleusReasoningTurn | null {
  const content = text.trim()
  return content ? { role: 'reasoning', content } : null
}

/**
 * Card status: the kernel request's own status, or 'unavailable' when the
 * page cannot decide it (no id saved with the card, or the request is gone).
 */
export type ApprovalCardStatus = 'pending' | 'approved' | 'denied' | 'unavailable'

export type NucleusApprovalTurn = {
  role: 'approval'
  tool: string
  /** The kernel approval request this card decides (null: cannot be decided here). */
  approvalId: string | null
  status: ApprovalCardStatus
  /** The gated action in plain words. */
  action: string
}

/**
 * Where the agent's context was compacted (wish e4b3ffab): older turns became a summary for
 * the model. The transcript keeps every message; this is only a quiet marker line.
 */
export type NucleusCompactionTurn = { role: 'compaction' }

export function compactionTurn(): NucleusCompactionTurn {
  return { role: 'compaction' }
}

export type NucleusTurn =
  | NucleusConversationTurn
  | NucleusReasoningTurn
  | NucleusToolPreviewTurn
  | NucleusApprovalTurn
  | NucleusCompactionTurn

export type NucleusChatEntry = NucleusTurn & { key: string }

export function userTurn(
  text: string,
  attachments: AssistantAttachmentMeta[] = [],
  messageId?: string,
): NucleusConversationTurn {
  return {
    role: 'user',
    content: text,
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(messageId ? { messageId } : {}),
  }
}

/**
 * Final assistant turn from the sanitized stream response (the page sanitizes
 * inside its fetch try/catch so FinalAnswerFormatError surfaces as a failed
 * turn). Returns null when empty so a blank bubble is never rendered.
 */
export function assistantTurnFromResponse(
  sanitizedText: string,
  usage?: ReplyCost,
  replyMessageId?: string,
  budgetEnd?: BudgetEnd | null,
): NucleusConversationTurn | null {
  const content = sanitizedText.trim()
  if (!content) return null
  return {
    role: 'assistant',
    content,
    ...(usage ? { usage } : {}),
    ...(replyMessageId ? { replyMessageId } : {}),
    ...(budgetEnd ? { budgetEnd } : {}),
  }
}

/**
 * One part of a reply's cost in words: the answer; a tool by its chat title (its registry name
 * when the chat has none); background work by its task's label (the raw task id when the
 * catalog does not know it).
 */
export function replyCostPartLabel(part: Pick<ReplyCostPart, 'kind' | 'key'>): string {
  if (part.kind === 'answer') return m.chat_reply_cost_part_answer()
  if (part.kind === 'tool') return CHAT_TOOL_COPY[part.key]?.title ?? part.key
  if (part.key === UNATTRIBUTED_ID) return m.chat_reply_cost_part_unattributed()
  return isAiTaskId(part.key) ? aiTaskLabel(part.key) : part.key
}

export function failedTurn(
  message: string,
  opts?: { providerSetup?: true; aiOff?: 'credit' | 'budget' },
): NucleusConversationTurn {
  return {
    role: 'assistant',
    content: message,
    failed: true,
    ...(opts?.providerSetup ? { providerSetup: true } : {}),
    ...(opts?.aiOff ? { aiOff: opts.aiOff } : {}),
  }
}

/**
 * The person pressed Stop (wish c08b7460): "Stopped." as a quiet status line. It is not an
 * error — a turn that ended for any other reason is a failedTurn with an honest message.
 */
export function stoppedTurn(): NucleusConversationTurn {
  return { role: 'assistant', content: m.chat_stopped(), stopped: true }
}

/** A tool step: the tool, its bounded input summary, and how it went once it ended. */
export function toolPreviewTurn(
  tool: string,
  inputSummary: string | null,
  step: {
    stepId?: string | null
    status?: ToolStepStatus | null
    resultSummary?: string | null
    correctable?: boolean
  } = {},
): NucleusToolPreviewTurn {
  return {
    role: 'tool_preview',
    tool,
    inputSummary,
    stepId: step.stepId ?? null,
    status: step.status ?? null,
    resultSummary: step.resultSummary ?? null,
    ...(step.correctable ? { correctable: true } : {}),
  }
}

/** The entries with the step `stepId` ended (failed or done, with its result summary). */
export function withToolStepFinished<T extends NucleusChatEntry>(
  entries: T[],
  finished: { stepId: string; failed: boolean; correctable?: boolean; resultSummary: string | null },
): T[] {
  return entries.map((e) =>
    e.role === 'tool_preview' && e.stepId === finished.stepId
      ? {
          ...e,
          status: finished.failed ? 'failed' : 'done',
          resultSummary: finished.resultSummary,
          ...(finished.failed && finished.correctable ? { correctable: true } : {}),
        }
      : e,
  )
}

/** Steps still running when the reply ended (stopped, failed) ended with it. */
export function withRunningStepsStopped<T extends NucleusChatEntry>(entries: T[]): T[] {
  return entries.map((e) => (e.role === 'tool_preview' && e.status === 'running' ? { ...e, status: 'stopped' } : e))
}

export { approvalActionLabel }

/** Approval card — the action is queued, not executed, until the owner decides. */
export function approvalRequiredTurn(input: {
  tool: string
  approvalId: string | null
  status: ApprovalCardStatus
}): NucleusApprovalTurn {
  return {
    role: 'approval',
    tool: input.tool,
    approvalId: input.approvalId,
    status: input.status,
    action: approvalActionLabel(input.tool),
  }
}

/** The entries with one approval card moved to its decided status. */
export function withApprovalStatus<T extends NucleusChatEntry>(
  entries: T[],
  approvalId: string,
  status: ApprovalCardStatus,
): T[] {
  return entries.map((e) =>
    e.role === 'approval' && e.approvalId === approvalId ? { ...e, status } : e,
  )
}

function persistedApprovalId(m: PersistedChatMessage): string | null {
  const id = m.metadata?.approvalId
  return typeof id === 'string' && id.length > 0 ? id : null
}

/** Approval request ids saved with the transcript's approval cards (page load looks up their status). */
export function persistedApprovalIds(messages: PersistedChatMessage[]): string[] {
  const ids: string[] = []
  for (const m of messages) {
    if (m.role !== 'assistant' || m.metadata?.variant !== 'approval_required') continue
    const id = persistedApprovalId(m)
    if (id) ids.push(id)
  }
  return ids
}

/**
 * Transcript turns that come straight from stream progress events (reasoning,
 * tool previews, approval gates). Everything else returns null — the status line
 * and final-response handling own those.
 */
export function nucleusTurnForProgressEvent(event: ChatProgressEvent): NucleusTurn | null {
  if (event.type === 'thinking') return reasoningTurn(event.content)
  if (event.type === 'tool.preview') {
    return toolPreviewTurn(event.tool, event.inputSummary, {
      stepId: event.stepId ?? null,
      status: event.stepId ? 'running' : null,
    })
  }
  if (event.type === 'approval.required') {
    return approvalRequiredTurn({
      tool: event.tool,
      approvalId: event.approvalId,
      status: 'pending',
    })
  }
  return null
}

/** A stored reply's cost (metadata.usage); a malformed one is a broken row and fails loud. */
function storedReplyCost(m: PersistedChatMessage): ReplyCost | undefined {
  const raw = m.metadata?.usage
  if (raw === undefined || raw === null) return undefined
  const parsed = replyCostSchema.safeParse(raw)
  if (!parsed.success) throw new Error(`chat message ${m.id} holds a malformed reply cost`)
  return parsed.data
}

/** A stored reply's budget end (metadata.budgetEnd); anything else there is a broken row and fails loud. */
function storedBudgetEnd(m: PersistedChatMessage): BudgetEnd | undefined {
  const raw = m.metadata?.budgetEnd
  if (raw === undefined || raw === null) return undefined
  if (!isBudgetEnd(raw)) throw new Error(`chat message ${m.id} holds a malformed budget end`)
  return raw
}

/** A stored step's end: done/failed as recorded; a step stored as running never ended (stopped). */
function storedToolStep(m: PersistedChatMessage): Parameters<typeof toolPreviewTurn>[2] {
  const meta = m.metadata ?? {}
  const stepId = typeof meta.stepId === 'string' ? meta.stepId : null
  const recorded = meta.status
  const status: ToolStepStatus | null =
    recorded === 'done' || recorded === 'failed' ? recorded : recorded === 'running' ? 'stopped' : null
  const resultSummary = typeof meta.resultSummary === 'string' ? meta.resultSummary : null
  const correctable = status === 'failed' && meta.correctable === true
  return { stepId, status, resultSummary, ...(correctable ? { correctable: true } : {}) }
}

/**
 * Rebuild the transcript from persisted chat_message rows (page load). Mirrors
 * the live view: user/assistant turns, reasoning, tool previews and approval
 * cards; tool-call/result machinery stays hidden, as it does live.
 */
export function nucleusTurnsFromPersisted(
  messages: PersistedChatMessage[],
  /** Current kernel status per approval id (from persistedApprovalIds). */
  approvalStatuses: Record<string, 'pending' | 'approved' | 'denied'>,
  /** Pending kernel approval id per tool — links cards saved before cards carried an id. */
  pendingByTool: Record<string, string> = {},
): NucleusTurn[] {
  const out: NucleusTurn[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      out.push(userTurn(m.content, storedAttachmentMetas(m.metadata), m.id))
      continue
    }
    if (m.role !== 'assistant') continue
    const variant = m.metadata?.variant
    const tool = typeof m.metadata?.tool === 'string' ? m.metadata.tool : null
    if (variant === 'compaction') {
      out.push(compactionTurn())
    } else if (variant === undefined || variant === null) {
      const turn = assistantTurnFromResponse(m.content, storedReplyCost(m), m.id, storedBudgetEnd(m))
      if (turn) out.push(turn)
    } else if (variant === 'thinking') {
      const turn = reasoningTurn(m.content)
      if (turn) out.push(turn)
    } else if (variant === 'tool_preview' && tool) {
      out.push(toolPreviewTurn(tool, m.content || null, storedToolStep(m)))
    } else if (variant === 'approval_required' && tool) {
      const savedId = persistedApprovalId(m)
      if (savedId) {
        out.push(
          approvalRequiredTurn({
            tool,
            approvalId: savedId,
            status: approvalStatuses[savedId] ?? 'unavailable',
          }),
        )
      } else if (pendingByTool[tool]) {
        out.push(approvalRequiredTurn({ tool, approvalId: pendingByTool[tool], status: 'pending' }))
      } else {
        out.push(approvalRequiredTurn({ tool, approvalId: null, status: 'unavailable' }))
      }
    }
  }
  return out
}

/**
 * Quiet status line for stream progress. Agent machinery collapses to one
 * label; reasoning and tool previews (rendered inline), text deltas, and approval
 * cards (rendered as cards) surface nothing here.
 */
export function statusLabelForProgressEvent(event: ChatProgressEvent): string | null {
  switch (event.type) {
    case 'thinking':
      return null
    case 'message_delta':
      return null
    case 'tool.preview':
      return null
    case 'tool.finished':
      return null
    case 'approval.required':
      return null
    case 'turn.accepted':
      return null
    case 'memory.saved':
      return null
    case 'agent_progress':
      return event.label
    case 'tool_call':
    case 'tool_executing':
      return toolLabel(event.tool)
    case 'tool_progress':
      return event.label || toolLabel(event.tool)
    case 'tool_result':
      return m.chat_preparing_reply()
  }
}
