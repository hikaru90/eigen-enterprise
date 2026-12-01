/**
 * The onboarding hand-off contract (phase-2e, kept by polish P-1): when the
 * welcome wizard completes, it marks the agent's greeting turn as pending; the
 * assistant panel takes the mark once it is up (the shell mounts after the
 * full-screen first run ends) and streams the greeting into the panel.
 *
 * The mark lives in sessionStorage so it survives the remount between the
 * wizard and the shell; where storage is unavailable an in-memory flag in this
 * module (shared by the page and the shell) carries it instead.
 */

export const HANDOFF_PENDING_KEY = 'ee.onboarding-handoff-pending'

let pendingInMemory = false

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const session = (): StorageLike => sessionStorage

export function markHandoffPending(storage: () => StorageLike = session): void {
  try {
    storage().setItem(HANDOFF_PENDING_KEY, '1')
  } catch {
    pendingInMemory = true
  }
}

/** Exactly once: whoever takes the pending mark starts the greeting. */
export function takePendingHandoff(storage: () => StorageLike = session): boolean {
  let pending = pendingInMemory
  pendingInMemory = false
  try {
    const store = storage()
    if (store.getItem(HANDOFF_PENDING_KEY) === '1') {
      store.removeItem(HANDOFF_PENDING_KEY)
      pending = true
    }
  } catch {
    // storage unavailable: the in-memory flag decides
  }
  return pending
}

/**
 * The member first-run's hand-off (plan/member-first-run.md): the brain's
 * welcome is already in the member's conversation (seeded server-side, no LLM
 * call), so the panel only opens on it — nothing streams. Same carrier as the
 * owner's mark, its own key.
 */
export const CHAT_OPEN_PENDING_KEY = 'ee.member-welcome-chat-pending'

let chatOpenInMemory = false

export function markChatOpenPending(storage: () => StorageLike = session): void {
  try {
    storage().setItem(CHAT_OPEN_PENDING_KEY, '1')
  } catch {
    chatOpenInMemory = true
  }
}

/** Exactly once: whoever takes the mark opens the chat. */
export function takePendingChatOpen(storage: () => StorageLike = session): boolean {
  let pending = chatOpenInMemory
  chatOpenInMemory = false
  try {
    const store = storage()
    if (store.getItem(CHAT_OPEN_PENDING_KEY) === '1') {
      store.removeItem(CHAT_OPEN_PENDING_KEY)
      pending = true
    }
  } catch {
    // storage unavailable: the in-memory flag decides
  }
  return pending
}
