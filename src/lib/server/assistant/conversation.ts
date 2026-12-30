import { approvalModeFromResponse } from '$lib/chat/approvals-client'
import {
  nucleusTurnsFromPersisted,
  persistedApprovalIds,
} from '$lib/components/assistant/nucleus-chat'
import type { ApprovalModeState, AssistantConversation } from '$lib/components/assistant/types'
import { getUserRole, isAdminRole } from '$lib/server/auth/user-role'
import {
  loadApprovalStatuses,
  loadConversationOfSession,
  loadCurrentConversation,
  loadPendingApprovalsByTool,
} from '$lib/server/chat/current-conversation'
import { isTurnRunning } from '$lib/server/chat/running-turns'
import { companyChats } from '$lib/server/chat/conversation-search'
import { getDb } from '$lib/server/db'
import { isCompanyProviderReady } from '$lib/server/llm/provider-ready'

/**
 * The company agent's current conversation for one member (polish P-1: the
 * chat moved from `/` into the shell's assistant panel). The chat survives
 * navigation: the session and its stored turns come from Postgres
 * (chat_message), approval cards carry their current kernel status.
 */
export async function loadAssistantConversation(
  userId: string,
  fetch: typeof globalThis.fetch,
  /** A past chat session of this person (History, wish b1790492); omitted: the current one. */
  sessionId?: string,
): Promise<AssistantConversation> {
  const isAdmin = isAdminRole(await getUserRole(userId))
  const transcript = await loadAssistantTranscript(userId, sessionId)

  let approvalMode: ApprovalModeState | null = null
  if (isAdmin) {
    const res = await fetch('/api/approvals/mode')
    const mode = res.ok ? approvalModeFromResponse(await res.json()) : null
    if (!mode) console.error('[assistant] approval mode load failed', { status: res.status })
    approvalMode = mode ? { status: 'ok', mode } : { status: 'unavailable' }
  }

  return {
    ...transcript,
    running: transcript.sessionId !== null && isTurnRunning(transcript.sessionId),
    providerReady: await isCompanyProviderReady(),
    isAdmin,
    approvalMode,
  }
}

/**
 * The transcript alone (session id + turns): the chat's current session, or
 * one of the person's own past sessions (assistant.conversation_get reads this).
 */
export async function loadAssistantTranscript(
  userId: string,
  sessionId?: string,
): Promise<Pick<AssistantConversation, 'sessionId' | 'turns'>> {
  const conversation =
    sessionId === undefined
      ? await loadCurrentConversation(getDb(), userId)
      : await loadConversationOfSession(getDb(), userId, sessionId)
  const approvalStatuses = await loadApprovalStatuses(
    getDb(),
    persistedApprovalIds(conversation.messages),
  )
  return {
    sessionId: conversation.sessionId,
    turns: nucleusTurnsFromPersisted(
      conversation.messages,
      approvalStatuses,
      await loadPendingApprovalsByTool(getDb()),
    ),
  }
}

/** A colleague's chat, to read: the turns alone. The caller has checked that the reader is a member. */
export async function loadColleagueTranscript(personId: string, sessionId: string): Promise<AssistantConversation['turns']> {
  const { messages } = await companyChats(getDb(), (db) => loadConversationOfSession(db, personId, sessionId))
  const statuses = await loadApprovalStatuses(getDb(), persistedApprovalIds(messages))
  return nucleusTurnsFromPersisted(messages, statuses)
}
