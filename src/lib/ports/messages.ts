/**
 * Ports of Messages (modules/messages, a static core module): types only (plan/phase-module-releases.md §11).
 *
 * Who may be in a DM or channel call is decided by the conversation's owner, Messages, never by Calls
 * (plan/video-calls.md §2):
 * - `messages.call-contexts`: the conversation as a person may start a call in it, and whether a person
 *   may be in its call right now.
 * - `messages.call-log`: a DM/channel call that is over becomes one call line in that conversation
 *   ("Call, 4 min" / "Missed call"), once per call.
 */
export type ConversationKind = 'dm' | 'channel'

export type CallContext = {
  /** "#general", or the DM's people ("Ann Example, Ben Example"). */
  title: string
  /** Everyone who may be in this conversation's call (the actor included). */
  memberIds: string[]
}

export type CallContextPort = {
  /**
   * The conversation as `actorId` may start a call in it (they may post
   * there; archived channels are closed), or null — not found and forbidden
   * look the same (fail closed).
   */
  open(actorId: string, kind: ConversationKind, contextId: string): Promise<CallContext | null>
  /** Whether the person may be in this conversation's call right now. */
  isMember(userId: string, kind: ConversationKind, contextId: string): Promise<boolean>
}

/** How a DM/channel call ended, for the conversation's history. */
export type CallEnded = {
  callId: string
  contextKind: ConversationKind
  contextId: string
  /** Who started the call (the history line's author). */
  startedBy: string
  outcome: 'ended' | 'missed' | 'declined'
  /** From the first answer to the end, whole seconds; set exactly when answered (`ended`). */
  durationSeconds: number | null
  endedAt: Date
}

/** Calls tells the conversation's owner that a call there is over, once per call. Meetings are not told. */
export type CallLogPort = {
  callEnded(ended: CallEnded): Promise<void>
}
