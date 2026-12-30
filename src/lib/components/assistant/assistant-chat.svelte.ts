import type { AssistantAttachment } from './attachments'
import type { ChatRoute } from '$lib/chat/chat-routes'
import type { ApprovalModeState, AssistantConversation } from './types'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { z } from 'zod'
import { replyCostOpen, replyCostSchema, type AiUsageToday } from '$lib/ai-usage/usage'
import {
  ApprovalRequestFailed,
  postApprovalDecision,
  type ApprovalDecision,
} from '$lib/chat/approvals-client'
import { sanitizeFinalAnswerText, turnNotEditableMessage } from '$lib/chat/chat-stream-types'
import {
  chatFailureMessage,
  consumeChatNdjsonStream,
  ChatStreamError,
} from '$lib/chat/consume-chat-ndjson'
import { m } from '$lib/paraglide/messages.js'
import { ArtifactPanel } from './artifact-panel-state.svelte'
import { activityKindForEvent, type BrainActivity, type BrainActivityKind } from './brain-activity'
import {
  assistantTurnFromResponse,
  failedTurn,
  nucleusTurnForProgressEvent,
  statusLabelForProgressEvent,
  stoppedTurn,
  userTurn,
  withApprovalStatus,
  withRunningStepsStopped,
  withToolStepFinished,
  compactionTurn,
  type NucleusChatEntry,
  type NucleusTurn,
} from './nucleus-chat'

export type AssistantChatDeps = {
  fetch: typeof globalThis.fetch
  /** The assistant's voice (gateway TTS); cancelSpeak stops it. */
  speak: (markdown: string) => void
  cancelSpeak: () => void
}

type ChatRequestBody =
  | {
      message: string
      attachments?: AssistantAttachment[]
      sessionId?: string
      /** Edit-and-resend: the stored message this one replaces (with everything after it). */
      replacesMessageId?: string
      /** The one door's route for these words (one-door.svelte.ts); only this turn carries it. */
      routedAs?: ChatRoute
    }
  | { bootstrap: true; onboardingHandoff: true; sessionId?: string }
  | { bootstrap: true; approvalContinuation: string; sessionId?: string }

/** While a turn runs on the server without this page, the chat reads it again this often. */
export const BACKGROUND_POLL_MS = 1000

/**
 * A reply whose cost is "so far" (background work it set off still runs) is read again this
 * often during its first minute, then less often, and no longer after ten minutes (the line keeps
 * saying "so far"; the next load of the conversation follows it again).
 */
export const REPLY_COST_POLL_MS = 3000
export const REPLY_COST_SLOW_POLL_MS = 15_000
export const REPLY_COST_FAST_FOR_MS = 60_000
export const REPLY_COST_FOLLOW_FOR_MS = 10 * 60_000

/** GET /api/assistant/reply-cost (settings.my_ai_usage {reply_message_id}). */
const replyCostReadSchema = z.object({ reply: replyCostSchema.nullable() })

/** One reply whose cost the chat follows: its next read, null while a read is in flight. */
type CostFollow = { timer: ReturnType<typeof setTimeout> | null }

/** What the chat says while a turn runs on the server that this page no longer streams. */
export const backgroundStatus = (): string => m.chat_background_status()

export type ConversationLoad = 'idle' | 'loading' | 'ready' | 'failed'

/** How an edited message went: sent, refused (the conversation stays as it was), or the turn failed. */
export type ResendOutcome = 'sent' | 'refused' | 'failed'

/** A stream's member turn: its entry (to name it once accepted) and, for an edit, what it replaced. */
type StreamTurn = {
  userKey: string
  replaced?: { at: number; entries: NucleusChatEntry[] }
  /** Sent while a turn still runs: it steers that turn (its own stream, the chat stays busy with the turn). */
  steering?: true
}

/** One memory the chat saved (wish 390d1756): `id` counts the saves, so each plays its +1 and toast once. */
export type MemorySave = { id: number; source: 'brain' | 'proactive'; gist: string | null }

/**
 * The company agent's chat (moved from `/` into the assistant panel, polish
 * P-1; behavior unchanged): the current conversation restored from Postgres,
 * streamed turns over POST /api/chat (NDJSON), approval cards decided in
 * place with a continuation turn, stop, and the onboarding hand-off greeting.
 * Lives in the shell, so it survives client-side navigation.
 */
export class AssistantChat {
  entries = $state<NucleusChatEntry[]>([])
  sessionId = $state<string | null>(null)
  busy = $state(false)
  status = $state<string | null>(null)
  load = $state<ConversationLoad>('idle')
  /** null until the conversation loaded; false = the panel shows the provider setup. */
  providerReady = $state<boolean | null>(null)
  isAdmin = $state(false)
  approvalMode = $state<ApprovalModeState | null>(null)
  decidingId = $state<string | null>(null)
  approvalErrors = $state<Record<string, string>>({})
  /** Bumped on "New conversation": the view remounts its composer state. */
  generation = $state(0)
  /** The past chat opened from History (its run id); null: the current conversation. */
  run = $state<number | null>(null)
  /**
   * A new conversation was started here: loading reads the setup (provider, approval mode) but
   * never the turns or session of the conversation before it.
   */
  fresh = $state(false)
  /**
   * A turn of this conversation runs on the server, but not in this page's
   * stream (the person left the chat while it worked, wish 7cab338c): the
   * chat shows it working and reads the transcript again until it ends.
   */
  background = $state(false)
  /**
   * The person's AI use today against the daily cap (GET /api/assistant/usage →
   * settings.my_ai_usage): null until read; read again after every reply.
   */
  usage = $state<AiUsageToday | null>(null)
  /** The last usage read failed (the meter says so instead of showing a stale amount). */
  usageFailed = $state(false)
  /** A Compact request is running (wish e4b3ffab). */
  compacting = $state(false)
  /** How the last Compact went, when it did not add a marker: nothing to compact yet, or it failed. */
  compactResult = $state<'nothing_to_compact' | 'failed' | null>(null)
  /** The latest memory a turn saved (memory.saved stream lines): the brain's +1 and the toast. */
  memorySaved = $state<MemorySave | null>(null)
  #memorySaves = 0
  /**
   * What the brain is doing in the turn this page streams (brain-activity.ts): the Ask pill's
   * step line names it; done or error when the turn ended. null: nothing yet.
   */
  activity = $state<BrainActivity | null>(null)

  /** The artifact the assistant created or changed, open beside the chat (plan/phase-artifacts.md). */
  readonly artifact: ArtifactPanel

  /** The view's hook for keeping the newest line in view (no effect needed). */
  onchange: (() => void) | null = null

  #deps: AssistantChatDeps
  #seq = 0
  /**
   * The read files each message of this session carried (by entry key), so
   * Edit can give them back. Browser memory only: the stored turn keeps only
   * name, kind and size, so a reloaded message comes back without them.
   */
  #sentFiles = new SvelteMap<string, AssistantAttachment[]>()
  #abort: AbortController | null = null
  /** The streams of steering messages (sent while a turn runs); Stop and New conversation end them too. */
  #steerAborts = new SvelteSet<AbortController>()
  #loading: Promise<void> | null = null
  /** Bumped per load: a load that was overtaken (another chat opened meanwhile) is dropped. */
  #loadSeq = 0
  /** The conversation URL last loaded (what a background turn's poll reads again). */
  #url = ''
  #pollTimer: ReturnType<typeof setTimeout> | null = null
  /** Replies whose cost is still "so far", by message id: read again until settled. */
  #costFollows = new SvelteMap<string, CostFollow>()

  constructor(deps: AssistantChatDeps) {
    this.#deps = deps
    this.artifact = new ArtifactPanel(deps.fetch)
  }

  /** Nothing said yet: the next message starts a conversation (asking the brain = a new chat). */
  get isNew(): boolean {
    return (
      this.entries.length === 0 &&
      this.sessionId === null &&
      !this.busy &&
      (this.fresh || this.load === 'ready')
    )
  }

  #changed(): void {
    this.onchange?.()
  }

  #append(turn: NucleusTurn | null): string | null {
    if (!turn) return null
    this.#seq += 1
    const key = `assistant-${this.#seq}`
    this.entries.push({ ...turn, key })
    this.#changed()
    return key
  }

  /**
   * The entry key of the one message Edit is offered on: the person's latest
   * message, once the server stored it, while no reply runs, and not after an
   * approval card (the decision is on record; a new message is the way on).
   */
  /**
   * The entry key of the reply Continue is offered under (wish 8571682b): the latest entry, an
   * answer the harness marked as its question's last step (budgetEnd), while no reply runs.
   * Structure only — never the reply's words.
   */
  get continuableKey(): string | null {
    if (this.busy || this.background) return null
    const last = this.entries.at(-1)
    return last?.role === 'assistant' && !last.failed && last.budgetEnd ? last.key : null
  }

  get editableKey(): string | null {
    if (this.busy || this.decidingId) return null
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i]!
      if (entry.role === 'approval') return null
      if (entry.role === 'user') return entry.messageId ? entry.key : null
    }
    return null
  }

  /** The read files a message of this session carried (null: not kept, e.g. after a reload). */
  sentFilesOf(key: string): AssistantAttachment[] | null {
    return this.#sentFiles.get(key) ?? null
  }

  /** Read the person's AI use today (the meter); a failure is shown, never a stale amount. */
  async refreshUsage(): Promise<void> {
    try {
      const res = await this.#deps.fetch('/api/assistant/usage', {
        headers: { accept: 'application/json' },
      })
      if (!res.ok) throw new Error(`usage read failed: HTTP ${res.status}`)
      this.usage = (await res.json()) as AiUsageToday
      this.usageFailed = false
    } catch (err) {
      console.error('[assistant] usage read failed', err)
      this.usage = null
      this.usageFailed = true
    }
  }

  /**
   * Follow every shown reply whose cost is still "so far" (the transcript load; the chat view's
   * mount): its line is read again until the background work it set off is done.
   */
  followOpenReplyCosts(): void {
    for (const entry of this.entries) {
      if (entry.role === 'assistant' && entry.replyMessageId && entry.usage && replyCostOpen(entry.usage)) {
        this.#followReplyCost(entry.replyMessageId)
      }
    }
  }

  /** Stop reading reply costs again (the chat view left, or another conversation opened). */
  stopReplyCostRefresh(): void {
    for (const follow of this.#costFollows.values()) {
      if (follow.timer !== null) clearTimeout(follow.timer)
    }
    this.#costFollows.clear()
  }

  #followReplyCost(messageId: string): void {
    if (this.#costFollows.has(messageId)) return
    const follow: CostFollow = { timer: null }
    this.#costFollows.set(messageId, follow)
    const startedAt = Date.now()
    const following = () => this.#costFollows.get(messageId) === follow
    const schedule = () => {
      const elapsed = Date.now() - startedAt
      if (elapsed >= REPLY_COST_FOLLOW_FOR_MS) {
        this.#costFollows.delete(messageId)
        return
      }
      follow.timer = setTimeout(() => void read(), elapsed < REPLY_COST_FAST_FOR_MS ? REPLY_COST_POLL_MS : REPLY_COST_SLOW_POLL_MS)
    }
    const read = async () => {
      follow.timer = null
      try {
        const res = await this.#deps.fetch(`/api/assistant/reply-cost?message=${encodeURIComponent(messageId)}`, {
          headers: { accept: 'application/json' },
        })
        if (!res.ok) throw new Error(`reply cost read failed: HTTP ${res.status}`)
        const { reply } = replyCostReadSchema.parse(await res.json())
        if (!following()) return
        if (reply) {
          for (const entry of this.entries) {
            if (entry.role === 'assistant' && entry.replyMessageId === messageId) entry.usage = reply
          }
        }
        if (reply && replyCostOpen(reply)) schedule()
        else this.#costFollows.delete(messageId)
      } catch (err) {
        // The line keeps its last amount, still saying "so far"; never a guessed one.
        console.error('[assistant] reply cost read failed', err)
        if (following()) this.#costFollows.delete(messageId)
      }
    }
    schedule()
  }

  /** Load the current conversation once (first open); later calls wait for it. */
  ensureLoaded(): Promise<void> {
    if (this.load === 'ready') return Promise.resolve()
    if (this.#loading) return this.#loading
    return this.#startLoad(
      this.run === null
        ? '/api/assistant/conversation'
        : `/api/assistant/conversation?run=${this.run}`,
    )
  }

  /**
   * Open a past chat of this person from History (wish b1790492) as the chat
   * itself: its transcript replaces the one shown, and the next message
   * continues that conversation (its session).
   */
  openRun(runId: number): Promise<void> {
    this.reset()
    this.fresh = false
    this.run = runId
    this.load = 'idle'
    return this.#startLoad(`/api/assistant/conversation?run=${runId}`)
  }

  /** Open the conversation that raised an approval (the dashboard's Review). */
  openApproval(approvalId: string): Promise<void> {
    this.reset()
    this.fresh = false
    this.load = 'idle'
    return this.#startLoad(`/api/assistant/conversation?approval=${encodeURIComponent(approvalId)}`)
  }

  #startLoad(url: string, replace = false): Promise<void> {
    const seq = ++this.#loadSeq
    this.#url = url
    const loading = this.#fetchConversation(url, seq, replace).finally(() => {
      if (this.#loading === loading) this.#loading = null
    })
    this.#loading = loading
    return loading
  }

  /** Retry after a failed load. */
  reload(): Promise<void> {
    this.load = 'idle'
    return this.ensureLoaded()
  }

  async #fetchConversation(url: string, seq: number, replace: boolean): Promise<void> {
    // A background turn's poll keeps the transcript on screen while it reads.
    if (!replace) this.load = 'loading'
    try {
      const res = await this.#deps.fetch(url, {
        headers: { accept: 'application/json' },
      })
      if (!res.ok) throw new Error(`conversation load failed: HTTP ${res.status}`)
      const body = (await res.json()) as AssistantConversation
      if (seq !== this.#loadSeq) return
      // Live turns that arrived before the load finished stay after the saved ones
      // (a poll replaces the transcript: nothing streams live meanwhile).
      const live = replace ? [] : this.entries
      this.entries = []
      if (!this.fresh) for (const turn of body.turns) this.#append(turn)
      for (const entry of live) this.entries.push(entry)
      // A session started meanwhile (live turn) wins over the stored one.
      if (!this.fresh) this.sessionId = this.sessionId ?? body.sessionId
      this.providerReady = body.providerReady
      this.isAdmin = body.isAdmin
      this.approvalMode = body.approvalMode
      this.load = 'ready'
      this.#followBackground(!this.fresh && body.running)
      this.followOpenReplyCosts()
      this.#changed()
      if (!this.background) void this.refreshUsage()
    } catch (err) {
      if (seq !== this.#loadSeq) return
      this.#endBackground()
      console.error('[assistant] conversation load failed', err)
      this.load = 'failed'
    }
  }

  /**
   * The loaded conversation's turn still runs on the server: show it working
   * and read the transcript again shortly; once it ended, the chat is free.
   * A turn this page streams itself is shown by its stream, not here.
   */
  #followBackground(running: boolean): void {
    if (running && this.#abort === null) {
      this.background = true
      this.busy = true
      this.status = backgroundStatus()
      const seq = this.#loadSeq
      this.#pollTimer = setTimeout(() => {
        this.#pollTimer = null
        if (seq === this.#loadSeq) void this.#startLoad(this.#url, true)
      }, BACKGROUND_POLL_MS)
    } else if (this.background) {
      this.#endBackground()
    }
  }

  /** Stop following a background turn (it ended, or another chat opened); the turn itself runs on. */
  #endBackground(): void {
    if (this.#pollTimer !== null) clearTimeout(this.#pollTimer)
    this.#pollTimer = null
    if (!this.background) return
    this.background = false
    this.busy = false
    this.status = null
  }

  /**
   * Send one member message (the top bar and the panel composer both end here). Attached
   * files (already read) go with it; a message may be files alone.
   */
  async send(text: string, attachments: AssistantAttachment[] = [], routedAs?: ChatRoute): Promise<void> {
    const message = text.trim()
    if (!message && attachments.length === 0) return
    this.#deps.cancelSpeak()
    await this.ensureLoaded()
    // Sent while the agent still works (wish: steer the chat): the server places the message into
    // the running turn at its next step; it shows as waiting until the agent took it in.
    const steering = this.busy
    const userKey = this.#appendMemberTurn(message, attachments, steering)
    const body = {
      message,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(routedAs !== undefined ? { routedAs } : {}),
    }
    await this.#stream(body, steering ? { userKey, steering: true } : { userKey })
  }

  /**
   * Edit-and-resend (board a950ef11): the edited words replace the message
   * `key` names and everything after it (a stopped or finished reply) — here
   * and, on the server, in what the model sees — then the request runs again.
   * A refusal (the message is no longer editable) puts the conversation back.
   */
  async resend(
    key: string,
    text: string,
    attachments: AssistantAttachment[] = [],
  ): Promise<ResendOutcome> {
    const message = text.trim()
    if ((!message && attachments.length === 0) || this.busy) return 'refused'
    const at = this.entries.findIndex((e) => e.key === key)
    const target = this.entries[at]
    if (this.editableKey !== key || !target || target.role !== 'user' || !target.messageId) {
      this.#append(failedTurn(turnNotEditableMessage()))
      return 'refused'
    }
    this.#deps.cancelSpeak()
    const replaced = { at, entries: this.entries.slice(at) }
    this.entries = this.entries.slice(0, at)
    const userKey = this.#appendMemberTurn(message, attachments)
    const body = {
      message,
      ...(attachments.length > 0 ? { attachments } : {}),
      replacesMessageId: target.messageId,
    }
    return this.#stream(body, { userKey, replaced })
  }

  #appendMemberTurn(message: string, attachments: AssistantAttachment[], steering = false): string {
    const turn = userTurn(
      message,
      attachments.map(({ name, kind, sizeBytes }) => ({ name, kind, sizeBytes })),
    )
    const key = this.#append(steering ? { ...turn, steering: true } : turn)!
    if (attachments.length > 0) this.#sentFiles.set(key, attachments)
    return key
  }

  /** The server stored the member turn: name its entry, and continue its session. */
  #accepted(userKey: string, event: { sessionId: string; messageId: string; content?: string }): void {
    this.sessionId = event.sessionId
    const entry = this.entries.find((e) => e.key === userKey)
    if (entry && entry.role === 'user') {
      entry.messageId = event.messageId
      if (event.content !== undefined) entry.content = event.content
    }
    this.#changed()
  }

  /** The agent took in a steering message (or its stream ended): it no longer waits. */
  #steeringDone(userKey: string): void {
    const entry = this.entries.find((e) => e.key === userKey)
    if (entry && entry.role === 'user' && entry.steering) delete entry.steering
  }

  /** A refused edit: the edited entry leaves, the replaced turn comes back, the refusal is said. */
  #restoreReplaced(userKey: string, replaced: NonNullable<StreamTurn['replaced']>): void {
    this.#sentFiles.delete(userKey)
    this.entries = [...this.entries.filter((e) => e.key !== userKey), ...replaced.entries]
    this.#append(failedTurn(turnNotEditableMessage()))
  }

  /** The agent's first turn after the scripted onboarding (no member speech). */
  async startHandoff(): Promise<void> {
    await this.ensureLoaded()
    await this.#stream({ bootstrap: true, onboardingHandoff: true })
  }

  /**
   * A fresh chat session: the next message starts a new conversation. A turn
   * still running in the chat left behind runs on on the server (wish
   * 7cab338c): this page only stops listening to it; coming back shows it.
   */
  reset(): void {
    this.#deps.cancelSpeak()
    this.#abort?.abort()
    this.#abortSteering()
    this.#endBackground()
    this.stopReplyCostRefresh()
    this.run = null
    this.fresh = true
    this.entries = []
    this.#sentFiles.clear()
    this.sessionId = null
    this.status = null
    this.activity = null
    this.approvalErrors = {}
    this.artifact.close()
    this.generation += 1
    this.#changed()
  }

  /** The explicit Stop of the turn this page streams. */
  stop(): void {
    this.#deps.cancelSpeak()
    this.#abort?.abort()
    this.#abortSteering()
  }

  #abortSteering(): void {
    for (const ac of this.#steerAborts) ac.abort()
    this.#steerAborts.clear()
  }

  /**
   * Compact this conversation now (wish e4b3ffab; POST /api/assistant/conversation/compact =
   * assistant.conversation_compact): older turns become a summary in the agent's context, and
   * the transcript gets the quiet marker. Every message stays visible.
   */
  async compact(): Promise<void> {
    const sessionId = this.sessionId
    if (!sessionId || this.busy || this.compacting) return
    this.compacting = true
    this.compactResult = null
    try {
      const res = await this.#deps.fetch('/api/assistant/conversation/compact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      if (!res.ok) {
        console.error('[assistant] compact failed', { status: res.status, body: await res.text() })
        this.compactResult = 'failed'
        return
      }
      const body = (await res.json()) as { outcome?: unknown }
      if (body.outcome === 'compacted') this.#append(compactionTurn())
      else if (body.outcome === 'nothing_to_compact') this.compactResult = 'nothing_to_compact'
      else throw new Error(`compact answered an unknown outcome: ${JSON.stringify(body.outcome)}`)
    } catch (err) {
      console.error('[assistant] compact failed', err)
      this.compactResult = 'failed'
    } finally {
      this.compacting = false
    }
  }

  /**
   * Approval cards: the owner decides in place; the agent then gets a
   * continuation turn and re-runs (or drops) the gated step.
   */
  async decideApproval(approvalId: string, decision: ApprovalDecision): Promise<void> {
    if (this.busy || this.decidingId) return
    this.decidingId = approvalId
    this.approvalErrors = { ...this.approvalErrors, [approvalId]: '' }
    try {
      const decided = await postApprovalDecision(this.#deps.fetch, approvalId, decision)
      this.entries = withApprovalStatus(this.entries, approvalId, decided.status)
    } catch (err) {
      console.error('[assistant] approval decision failed', err)
      // Fixed words only — never the server's text.
      this.approvalErrors = {
        ...this.approvalErrors,
        [approvalId]:
          err instanceof ApprovalRequestFailed && err.status === 409
            ? m.chat_approval_already_decided()
            : m.chat_approval_failed(),
      }
      return
    } finally {
      this.decidingId = null
    }
    await this.#stream({ bootstrap: true, approvalContinuation: approvalId })
  }

  #setActivity(kind: BrainActivityKind | null): void {
    this.activity = kind === null ? null : { kind, at: Date.now() }
  }

  async #stream(request: ChatRequestBody, turn?: StreamTurn): Promise<ResendOutcome> {
    // A steering message rides beside the running turn: the chat stays that turn's (busy, status, Stop).
    const steering = turn?.steering === true
    if (!steering) {
      this.busy = true
      this.status = null
      this.#setActivity('thinking')
    }
    this.#changed()
    const body: ChatRequestBody = this.sessionId
      ? { ...request, sessionId: this.sessionId }
      : request
    const ac = new AbortController()
    if (steering) this.#steerAborts.add(ac)
    else this.#abort = ac
    // A "New conversation" while this turn streams must not adopt its session.
    const generation = this.generation

    try {
      const res = await this.#deps.fetch('/api/chat', {
        signal: ac.signal,
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
        body: JSON.stringify(body),
      })
      if (res.status === 409 && turn?.replaced && generation === this.generation) {
        // The edit was refused before anything changed on the server.
        console.error('[assistant] edit refused: HTTP 409')
        this.#restoreReplaced(turn.userKey, turn.replaced)
        return 'refused'
      }
      // The status/body are for the console only — never rendered to the user.
      if (!res.ok) throw new Error(`chat request failed: HTTP ${res.status}`)

      let answerPreview: string | undefined
      const done = await consumeChatNdjsonStream(
        res,
        (event) => {
          const step = activityKindForEvent(event)
          if (step && generation === this.generation) this.#setActivity(step)
          if (event.type === 'turn.accepted') {
            if (turn && generation === this.generation) this.#accepted(turn.userKey, event)
            return
          }
          if (event.type === 'memory.saved') {
            if (generation === this.generation) {
              this.#memorySaves += 1
              this.memorySaved = { id: this.#memorySaves, source: event.source, gist: event.gist }
            }
            return
          }
          if (event.type === 'tool_result' && event.tool === 'answer_question') {
            answerPreview = event.preview
          }
          if (event.type === 'tool.finished') {
            if (generation === this.generation) {
              this.entries = withToolStepFinished(this.entries, event)
              // An artifact the assistant wrote opens beside the chat (again after each change).
              if (event.artifact) void this.artifact.show(event.artifact.fileId)
              this.#changed()
            }
            return
          }
          this.#append(nucleusTurnForProgressEvent(event))
          if (!steering) this.status = statusLabelForProgressEvent(event)
          this.#changed()
        },
        ac.signal,
      )

      if (generation !== this.generation) return 'failed'
      if (done.steered) {
        // The running turn took it in; that turn's reply (on its stream) answers it.
        if (done.sessionId) this.sessionId = done.sessionId
        return 'sent'
      }
      const responseText = sanitizeFinalAnswerText(done.response ?? '', answerPreview)
      if (done.sessionId) this.sessionId = done.sessionId
      const reply = assistantTurnFromResponse(responseText, done.usage, done.messageId, done.budgetEnd)
      if (reply) {
        this.#deps.speak(reply.content)
        this.#append(reply)
        // Background work the reply set off still runs: its cost line follows it until done.
        if (done.usage && replyCostOpen(done.usage) && done.messageId) this.#followReplyCost(done.messageId)
      }
      this.#setActivity('done')
      return 'sent'
    } catch (err) {
      if (generation !== this.generation) return 'failed'
      if ((err as Error)?.name === 'AbortError' && ac.signal.aborted) {
        // The person's Stop (only stop() aborts this stream's controller while its generation
        // lasts) ends the running turn's stream, which says so once; a steering stream ends quietly.
        if (!steering) {
          this.#setActivity(null)
          this.#append(stoppedTurn())
        }
      } else if ((err as Error)?.name === 'AbortError') {
        // Wish c08b7460: the browser cancelled the request itself (WebKit cancels a load as
        // "Fetch is aborted"; Firefox on a navigation that turns into a download) — no Stop was
        // pressed. The turn runs on on the server; never call this "Stopped.".
        this.#setActivity('error')
        console.error('[assistant] chat stream cut off without a Stop', {
          sessionId: this.sessionId,
          steering,
          error: err,
        })
        this.#append(failedTurn(m.chat_stream_cut_off()))
      } else {
        this.#setActivity('error')
        console.error('[assistant] chat stream failed', err)
        // No raw error text reaches the user (code <-> harness <-> user).
        const message = chatFailureMessage(err)
        // Missing provider configuration gets a door, not just a wall: link to setup.
        const notConfigured = err instanceof ChatStreamError && err.code === 'llm_not_configured'
        if (notConfigured) this.providerReady = false
        const code = err instanceof ChatStreamError ? err.code : undefined
        if (code === 'ai_credit_empty') this.#append(failedTurn(m.chat_ai_credit_empty(), { aiOff: 'credit' }))
        else if (code === 'ai_budget_not_set') this.#append(failedTurn(m.chat_ai_budget_not_set(), { aiOff: 'budget' }))
        else if (code === 'content_blocked') this.#append(failedTurn(m.chat_content_blocked()))
        else this.#append(failedTurn(message, notConfigured ? { providerSetup: true } : undefined))
      }
      return 'failed'
    } finally {
      if (steering) {
        this.#steerAborts.delete(ac)
        if (turn) this.#steeringDone(turn.userKey)
      }
      // A steering message's own steps (its own turn, after the one it was sent into ended) stop
      // with it; while the chat is busy they belong to the running turn's stream.
      if (generation === this.generation && (!steering || !this.busy)) {
        this.entries = withRunningStepsStopped(this.entries)
        // Every reply (finished, stopped or failed) may have cost something: read the meter again.
        void this.refreshUsage()
      }
      if (this.#abort === ac) {
        this.busy = false
        this.status = null
        this.#abort = null
      }
      this.#changed()
    }
  }
}
