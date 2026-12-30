import type { AssistantAttachment } from './attachments'
import type { AssistantTab } from './types'
import { m } from '$lib/paraglide/messages.js'
import { AssistantChat, type AssistantChatDeps } from './assistant-chat.svelte'
import { ComposerAttachments } from './composer-attachments.svelte'
import { takePendingChatOpen, takePendingHandoff } from './handoff'
import { OneDoor, type ChatRoute } from './one-door.svelte'
import { readPanelSession, writePanelSession } from './panel-session'
import {
  PANEL_DEFAULT_WIDTH,
  clampPanelWidth,
  readPanelWidth,
  writePanelWidth,
  middleSplitWidth,
} from './panel-width'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

/** The composer while it holds a sent message for editing (board a950ef11). */
export type ComposerEdit = {
  /** The transcript entry being edited (AssistantChat.editableKey). */
  key: string
  /** Files the message carried that this browser no longer holds (a reloaded message): attach them again. */
  missingFiles: string[]
  /** What the composer held before: Cancel gives it back. */
  stash: { draft: string; attachments: AssistantAttachment[] }
}

export type AssistantDeps = AssistantChatDeps & {
  /** Where the panel width is remembered (per browser; may throw). */
  storage: () => StorageLike
  /** Where open/closed and the tab are kept for this browser tab, across full page loads (may throw). */
  sessionStorage: () => StorageLike
  /** The window's width, for the 60% cap. */
  viewportWidth: () => number
}

/**
 * The one assistant (polish P-1): the shell's top bar ("Ask the company brain…",
 * ⌘K) and the panel on the right of every signed-in page share this state.
 * One model (owner 2026-12-23): there is only the brain, and a chat is a conversation with it.
 * Asking — in the top bar or in an empty chat — starts a new conversation through the one door;
 * a reply inside a conversation always continues that conversation.
 * Explicit methods only — the bar, the panel and pages (dashboard, run list)
 * call them from their own event handlers.
 */
export class AssistantController {
  open = $state(false)
  tab = $state<AssistantTab>('chat')
  width = $state(PANEL_DEFAULT_WIDTH)
  /** The panel composer's draft (prefill lands here, never auto-sent). */
  draft = $state('')
  /** Set while the composer holds a sent message for editing; sending then replaces that turn. */
  editing = $state<ComposerEdit | null>(null)

  readonly chat: AssistantChat
  /** Files waiting in the panel composer (they survive closing the panel, like the draft). */
  readonly attachments: ComposerAttachments
  /** Files waiting in the top bar's field, apart from a reply being written in the panel. */
  readonly barAttachments: ComposerAttachments
  /** Which field the one door took its words from: its chip shows there. */
  doorFrom = $state<'bar' | 'composer'>('bar')
  /** The one door: Clef routes the words first (one-door.svelte.ts). */
  readonly door: OneDoor
  readonly fetch: typeof globalThis.fetch

  /** Registered by the bar / the panel composer when they mount. */
  barInput: HTMLTextAreaElement | null = null
  composerInput: HTMLTextAreaElement | null = null

  #deps: AssistantDeps
  /** The draft was written for the assistant (?prefill=): it goes to the chat, never filed. */
  #prefilled = false

  constructor(deps: AssistantDeps) {
    this.#deps = deps
    this.fetch = deps.fetch
    this.chat = new AssistantChat(deps)
    this.attachments = new ComposerAttachments(deps.fetch)
    this.barAttachments = new ComposerAttachments(deps.fetch)
    this.door = new OneDoor({ fetch: deps.fetch, ask: (text, route) => this.askNew(text, [], route) })
    const remembered = readPanelWidth(deps.storage)
    if (remembered !== null) this.width = clampPanelWidth(remembered, deps.viewportWidth())
  }

  /** ⌘K / Ctrl+K: into the top bar's input from anywhere. */
  focusBar(): void {
    this.barInput?.focus()
    this.barInput?.select()
  }

  openPanel(tab: AssistantTab = this.tab): void {
    this.tab = tab
    this.open = true
    this.#remember()
    void this.chat.ensureLoaded()
  }

  close(): void {
    this.open = false
    this.#remember()
  }

  /**
   * After a full page load (board de821eda): the panel comes back as this tab
   * left it, the conversation loading from the server. Called once on mount.
   */
  restoreSession(): void {
    const session = readPanelSession(this.#deps.sessionStorage)
    // The past chat that was open comes back, not the newest conversation.
    if (session?.run !== undefined) void this.chat.openRun(session.run)
    if (session?.open) this.openPanel(session.tab)
    else if (session) this.tab = session.tab
  }

  #remember(): void {
    writePanelSession(this.#deps.sessionStorage, {
      open: this.open,
      tab: this.tab,
      ...(this.chat.run !== null ? { run: this.chat.run } : {}),
    })
  }

  toggle(): void {
    if (this.open) this.close()
    else this.openPanel()
  }

  selectTab(tab: AssistantTab): void {
    this.tab = tab
    this.#remember()
  }

  /** The door's chip belongs in the panel: its words came from the composer, and that is in view. */
  get doorInPanel(): boolean {
    return this.doorFrom === 'composer' && this.open && this.tab === 'chat'
  }

  /**
   * The top bar's Enter. Words alone go through the one door (file, remind or ask); with files
   * they are a question about those files, so they go to a new conversation.
   */
  submitBar(text: string): void {
    const files = this.barAttachments.take()
    if (files.length > 0) {
      this.askNew(text, files)
      return
    }
    this.doorFrom = 'bar'
    void this.door.submit(text)
  }

  /** The top bar's "Start a chat": the person's own choice, so the words skip the one door. */
  startChatFromBar(text: string): void {
    this.askNew(text, this.barAttachments.take(), 'question')
  }

  /** Phones: tapping the top bar's field opens the full-screen chat, with what was dictated there. */
  enterFromBar(text: string): void {
    this.cancelEdit()
    // Still working: back to that conversation. Otherwise a new one (the last is one tap away).
    if (!this.chat.busy && !this.chat.isNew) this.chat.reset()
    const words = text.trim()
    if (words) this.draft = this.draft.trim() ? `${this.draft.trimEnd()} ${words}` : words
    this.openPanel('chat')
  }

  /** The dashboard's Review: the conversation that raised the approval. */
  openApproval(approvalId: string): void {
    this.cancelEdit()
    void this.chat.openApproval(approvalId)
    this.openPanel('chat')
  }

  /** Ask in a new conversation. What was being written in the open one stays in the composer. */
  askNew(text: string, attachments: AssistantAttachment[] = [], routedAs?: ChatRoute): void {
    if (!text.trim() && attachments.length === 0) return
    this.cancelEdit()
    if (!this.chat.isNew) this.chat.reset()
    this.ask(text, attachments, routedAs)
  }

  /**
   * Send into the open conversation; the panel opens on it. `routedAs`: the route the one door
   * took (the chat turn carries it).
   */
  ask(text: string, attachments: AssistantAttachment[] = [], routedAs?: ChatRoute): void {
    if (!text.trim() && attachments.length === 0) return
    // A new message from the top bar ends an edit: the edited one is no longer the latest.
    if (this.editing) this.cancelEdit()
    this.openPanel('chat')
    void this.chat.send(text, attachments, routedAs)
  }

  /** The panel composer's send: the edited message replaces its turn, else a new message. */
  submitComposer(text: string, attachments: AssistantAttachment[] = []): void {
    const edit = this.editing
    if (!edit) {
      const direct = this.#prefilled || attachments.length > 0 || !this.chat.isNew
      this.#prefilled = false
      if (direct) {
        this.ask(text, attachments)
        return
      }
      this.doorFrom = 'composer'
      void this.door.submit(text)
      return
    }
    if (!text.trim() && attachments.length === 0) return
    this.editing = null
    void this.chat.resend(edit.key, text, attachments).then((outcome) => {
      // Refused: the conversation is as it was, and the edited words wait in the composer.
      if (outcome === 'refused') {
        this.draft = text
        this.attachments.restore(attachments)
      }
    })
  }

  /**
   * Edit (board a950ef11): the person's latest message goes back into the
   * composer — its words and the files it carried — to change and send again.
   */
  startEdit(key: string): void {
    if (this.chat.editableKey !== key) return
    const entry = this.chat.entries.find((e) => e.key === key)
    if (!entry || entry.role !== 'user') return
    const stash = this.editing?.stash ?? { draft: this.draft, attachments: this.attachments.ready }
    const files = this.chat.sentFilesOf(key)
    this.draft = entry.content
    this.attachments.restore(files ?? [])
    this.editing = {
      key,
      missingFiles: files ? [] : (entry.attachments ?? []).map((file) => file.name),
      stash,
    }
    this.openPanel('chat')
    queueMicrotask(() => this.composerInput?.focus())
  }

  /** Leave the edit: the composer gets back what it held before. */
  cancelEdit(): void {
    const edit = this.editing
    if (!edit) return
    this.editing = null
    this.draft = edit.stash.draft
    this.attachments.restore(edit.stash.attachments)
  }

  /**
   * Continue (wish 8571682b): the reply ended its question at the budget; this sends the "continue"
   * the person would otherwise type — a new question with a fresh budget, on the same send path.
   */
  continueQuestion(): void {
    if (this.chat.continuableKey === null) return
    this.ask(m.chat_budget_continue_message())
  }

  /** History: one of the person's own past chats opens as the chat, ready to continue (wish b1790492). */
  openConversation(runId: number): void {
    this.editing = null
    this.#prefilled = false
    this.draft = ''
    this.attachments.clear()
    void this.chat.openRun(runId)
    this.openPanel('chat')
  }

  /** A fresh chat session; the composer is ready for its first message. */
  newConversation(): void {
    this.editing = null
    this.#prefilled = false
    this.chat.reset()
    this.draft = ''
    this.attachments.clear()
    this.openPanel('chat')
    queueMicrotask(() => this.composerInput?.focus())
  }

  /** A deep-linked draft (?prefill=): it waits in the composer for the member to send. */
  prefill(text: string): void {
    this.newConversation()
    this.draft = text
    this.#prefilled = true
  }

  /** While dragging: follow the pointer within the bounds. */
  resizeTo(width: number): void {
    this.width = clampPanelWidth(width, this.#deps.viewportWidth())
  }

  /** At the end of a drag (or a keyboard step): remember the width. */
  commitWidth(): void {
    writePanelWidth(this.#deps.storage, this.width)
  }

  /**
   * The split in the middle (wish d553350c): half of the area the panel shares with the page.
   * A double-click on the edge applies it with `remember`, which keeps it like a drag.
   */
  splitInMiddle(containerWidth: number, remember: boolean): void {
    this.width = middleSplitWidth(containerWidth, this.#deps.viewportWidth())
    if (remember) this.commitWidth()
  }

  /**
   * The onboarding hand-off (handoff.ts): the owner's greeting streams into the
   * opened panel; a member's first-run opens it on the brain's seeded welcome.
   */
  startPendingHandoff(): void {
    if (takePendingChatOpen()) this.openPanel('chat')
    if (!takePendingHandoff()) return
    this.openPanel('chat')
    void this.chat.startHandoff()
  }
}
