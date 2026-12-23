<script lang="ts">
  import type { AssistantController } from './assistant-controller.svelte'
  import { pastedImageFiles } from './pasted-images'
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import FoldVertical from '@lucide/svelte/icons/fold-vertical'
  import KeyRound from '@lucide/svelte/icons/key-round'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Play from '@lucide/svelte/icons/play'
  import Brain from '@lucide/svelte/icons/brain'
  import Square from '@lucide/svelte/icons/square'
  import { onMount, tick } from 'svelte'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import type { Pathname } from '$app/types'
  import type { QuickSearchEntry } from '$lib/kernel/search-tools'
  import { appHref } from '$lib/shell/href'
  import { replyCostAmount, replyCostLine, replyCostOpen, type ReplyCost } from '$lib/ai-usage/usage'
  import { putApprovalMode } from '$lib/chat/approvals-client'
  import AiUsagePill from '$lib/components/ai-usage-pill.svelte'
  import ApprovalCard from '$lib/components/approval-card.svelte'
  import ApprovalModeSelect from '$lib/components/approval-mode-select.svelte'
  import ChatMarkdown from '$lib/components/chat-markdown.svelte'
  import ChatReasoningStep from '$lib/components/chat-reasoning-step.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { isSendKey, typesOnTouch } from '$lib/components/keys/enter-sends'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { dictateInto } from '$lib/voice/dictation-insert'
  import VoiceDictation from '$lib/voice/voice-dictation.svelte'
  import AssistantContinueLast from './assistant-continue-last.svelte'
  import AssistantToolGroup from './assistant-tool-group.svelte'
  import AttachmentChip from './attachment-chip.svelte'
  import { ASSISTANT_ATTACHMENT_ACCEPT, assistantAttachmentLimitsText } from './attachments'
  import GrowingField from './growing-field.svelte'
  import { replyCostPartLabel } from './nucleus-chat'
  import OneDoorChip from './one-door-chip.svelte'
  import SpotlightResults from './spotlight-results.svelte'
  import { SpotlightSearch } from './spotlight-search.svelte'
  import { transcriptGroups } from './transcript-groups'
  import VoiceOutputToggle from './voice-output-toggle.svelte'

  /**
   * The Chat tab: the current conversation with the company's agent —
   * transcript (markdown, the model's reasoning collapsed above a reply, its tool steps folded into one quiet line (wish 9a507e8b), approval cards, and a quiet cost
   * line under each reply) and the composer:
   * attach · message · microphone · send/stop, the microphone directly left of send
   * (Contribute: improve voice input), and "Read replies aloud" labelled under it.
   * The mic is the one dictation control (`$lib/voice/voice-dictation.svelte`, as in
   * Contribute): while it records its bar takes the composer row; Done puts the words in at
   * the cursor for the person to read and send. It never sends by itself.
   * Enter sends and Shift+Enter breaks the line; on touch Enter breaks the line and the
   * button sends. The field grows with the text.
   * In an empty chat it is the same field as the top bar's (owner 2026-12-23): it finds pages and
   * people as you type, and Enter goes through the one door. Inside a conversation it replies.
   */
  let { assistant }: { assistant: AssistantController } = $props()

  const chat = $derived(assistant.chat)
  const groups = $derived(transcriptGroups(chat.entries))
  const attachments = $derived(assistant.attachments)
  let fileInputEl = $state<HTMLInputElement | undefined>(undefined)
  const canSend = $derived(
    !attachments.reading &&
      !(chat.isNew && assistant.door.busy) &&
      (assistant.draft.trim().length > 0 || attachments.ready.length > 0),
  )
  const search = new SpotlightSearch()
  const resultsId = 'assistant-composer-results'
  let boxEl = $state<HTMLDivElement | null>(null)
  let focused = $state(false)
  let inputEl = $state<HTMLTextAreaElement | undefined>(undefined)
  let transcriptEl = $state<HTMLDivElement | undefined>(undefined)
  /** The voice bar holds the composer row (recording, transcribing or saying why it can't). */
  let voiceActive = $state(false)
  /** An empty chat's field also finds pages and people while it has the focus. */
  const finding = $derived(chat.isNew && focused && !voiceActive)
  /** The person put the cursor in the message (dictation goes there, else after the text). */
  let cursorPlaced = false
  /** A touch keyboard (known in the browser only): its Enter is a new line. */
  let touch = $state(false)

  /** The reply's cost line: the amount in the overview's currency and tokens, "so far" while background work runs. */
  function costLine(cost: ReplyCost): string {
    const line = replyCostLine(cost)
    return replyCostOpen(cost) ? m.chat_reply_cost_so_far({ line }) : line
  }

  function costTitle(cost: ReplyCost): string {
    const title =
      cost.modelCalls === 1
        ? m.chat_reply_cost_title_one({ count: cost.modelCalls })
        : m.chat_reply_cost_title_many({ count: cost.modelCalls })
    return replyCostOpen(cost) ? `${title}. ${m.chat_reply_cost_open_title()}` : title
  }

  /** The newest line is in view; otherwise "Jump to end" shows over the transcript. */
  let atEnd = $state(true)

  function measureEnd(el: HTMLElement): void {
    atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  function scrollToBottom(): void {
    const el = transcriptEl
    if (!el) return
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
      measureEnd(el)
    })
  }

  /** "Jump to end": the transcript slides down (scrolling re-measures, so the button leaves at the end). */
  function jumpToEnd(): void {
    transcriptEl?.scrollTo({ top: transcriptEl.scrollHeight, behavior: 'smooth' })
  }

  /** The transcript mounts once a conversation has entries (often after loading): measure it then. */
  function trackEnd(el: HTMLElement): void {
    requestAnimationFrame(() => measureEnd(el))
  }

  onMount(() => {
    touch = typesOnTouch()
    assistant.composerInput = inputEl ?? null
    chat.onchange = scrollToBottom
    scrollToBottom()
    // Replies whose cost is still "so far" are read again while the chat is shown.
    const shown = chat
    shown.followOpenReplyCosts()
    return () => {
      if (assistant.composerInput === inputEl) assistant.composerInput = null
      if (chat.onchange === scrollToBottom) chat.onchange = null
      shown.stopReplyCostRefresh()
    }
  })

  /**
   * While the agent works, typed or dictated words steer it (wish: steer the chat): the send
   * button sends them; with nothing typed it stays Stop. An edit still waits for the turn.
   */
  const steerable = $derived(chat.busy && canSend && !assistant.editing)

  /**
   * The send button turns into Stop the moment a message goes out (wish c08b7460): the second
   * click of a double-click (MouseEvent.detail 2+) belongs to the send, never stops the turn it
   * just started. A single click, or Enter/Space on the button (detail 0), stops.
   */
  function stopClicked(event: MouseEvent): void {
    if (event.detail > 1) return
    chat.stop()
  }

  function send(): void {
    if (!canSend || (chat.busy && assistant.editing)) return
    if (voiceActive) return
    const text = assistant.draft.trim()
    search.clear()
    assistant.draft = ''
    assistant.submitComposer(text, attachments.take())
  }

  function openResult(entry: QuickSearchEntry): void {
    assistant.draft = ''
    search.clear()
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- appHref() is resolve() for a pathname held in data ($lib/shell/href)
    void goto(appHref(entry.href as Pathname))
  }

  function handleFilesChosen(e: Event): void {
    const input = e.currentTarget as HTMLInputElement
    const files = [...(input.files ?? [])]
    // Cleared so choosing the same file again fires another change.
    input.value = ''
    if (files.length > 0) void attachments.add(files)
  }

  /** Pasted images join the message like chosen files; text pastes as usual (wish 293258ad). */
  function handlePaste(e: ClipboardEvent): void {
    const images = pastedImageFiles(e.clipboardData)
    if (images.length === 0) return
    e.preventDefault()
    void attachments.add(images)
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (finding && search.arrow(e, assistant.draft)) return
    if (finding && search.picked && isSendKey(e)) {
      e.preventDefault()
      openResult(search.picked)
    } else if (isSendKey(e) && !typesOnTouch()) {
      e.preventDefault()
      send()
    } else if (e.key === 'Escape' && assistant.editing) {
      e.preventDefault()
      assistant.cancelEdit()
    }
  }

  /** The voice bar gave the row back: once the field is shown again it takes focus (a hidden one cannot). */
  async function focusField(): Promise<void> {
    await tick()
    inputEl?.focus({ preventScroll: true })
  }

  function handleVoiceTranscript(text: string): void {
    // Transcript fills the input (not auto-send): the user reviews the ASR
    // result and sends deliberately.
    if (!inputEl)
      throw new Error('assistant composer: the transcript arrived after the field went away')
    dictateInto(inputEl, text, cursorPlaced)
    cursorPlaced = true
  }
</script>

<div class="flex min-h-0 flex-1 flex-col" data-testid="assistant-chat">
  {#if chat.providerReady === false}
    <div
      class="mx-3 mt-3 flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-sm"
      data-testid="assistant-provider-missing"
    >
      <p class="flex items-center gap-2 font-medium">
        <KeyRound class="size-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
        {m.chat_provider_missing_title()}
      </p>
      <p class="text-xs text-foreground/60">
        {m.chat_provider_missing_body()}
      </p>
      <Button
        href={resolve('/settings/llm')}
        class="self-start"
        data-testid="assistant-provider-setup">{m.chat_provider_setup()}</Button
      >
    </div>
  {/if}

  {#if chat.load === 'failed'}
    <ErrorNotice
      class="mx-3 mt-3 rounded-2xl border border-destructive/40 px-4 py-2.5"
      testid="assistant-load-failed"
      error={m.chat_load_failed()}
      attempted="Loading the assistant conversation"
    >
      <Button variant="outline" onclick={() => void chat.reload()}>{m.chat_try_again()}</Button>
    </ErrorNotice>
  {/if}

  {#if chat.entries.length === 0 && !chat.busy}
    <div class="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 text-center">
      {#if chat.load === 'loading'}
        <LoaderCircle class="size-4 animate-spin text-muted-foreground" aria-label={m.chat_loading()} />
      {:else}
        <span
          class="mark mark-yellow mb-2 size-10 rounded-full"
          aria-hidden="true"
        >
          <Brain class="size-5" strokeWidth={2} />
        </span>
        <p class="type-section text-foreground">{m.chat_empty_title()}</p>
        <p class="type-small text-muted-foreground">
          {m.chat_empty_line()}
        </p>
      {/if}
    </div>
    {#if chat.isNew}
      <!-- The results float over this row (glass): it steps back meanwhile, its room stays. -->
      <div class={['shrink-0', finding && search.results.length > 0 && 'invisible']}>
        {#key chat.generation}<AssistantContinueLast {assistant} />{/key}
      </div>
    {/if}
  {:else}
    <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <div
      bind:this={transcriptEl}
      {@attach trackEnd}
      onscroll={(e) => measureEnd(e.currentTarget)}
      class="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-[max(1rem,calc((100%-48rem)/2))] pt-4 pb-4"
      role="log"
      aria-label={m.chat_transcript_label()}
      data-testid="nucleus-transcript"
    >
      {#each groups as group (group.key)}
        {#if group.kind === 'tools'}
          <AssistantToolGroup steps={group.steps} />
        {:else}
        {@const entry = group.entry}
        {#if entry.role === 'user'}
          <div class="group/message flex w-full flex-col items-end py-1.5">
            <div
              class={[
                'flex max-w-[85%] min-w-0 flex-col gap-1.5 rounded-2xl rounded-br-md bg-primary px-4 py-2.5 wrap-break-word text-primary-foreground dark:bg-secondary dark:text-secondary-foreground',
                (assistant.editing?.key === entry.key || entry.steering) && 'opacity-50',
              ]}
            >
              {#if entry.attachments?.length}
                <ul class="flex flex-wrap gap-1.5" aria-label={m.chat_attached_files()}>
                  {#each entry.attachments as file, i (i)}
                    <AttachmentChip
                      name={file.name}
                      kind={file.kind}
                      sizeBytes={file.sizeBytes}
                      tone="user"
                      testid="assistant-message-attachment"
                    />
                  {/each}
                </ul>
              {/if}
              {#if entry.content}
                <ChatMarkdown content={entry.content} tone="user" />
              {/if}
            </div>
            {#if entry.steering}
              <p class="mt-1 px-2 text-xs text-muted-foreground" role="status" data-testid="assistant-message-steering">
                {m.chat_steering()}
              </p>
            {/if}
            {#if chat.editableKey === entry.key && assistant.editing?.key !== entry.key}
              <Button
                variant="ghost"
                size="xs"
                class="mt-1 text-muted-foreground"
                aria-label={m.chat_edit_label()}
                title={m.chat_edit_title()}
                data-testid="assistant-message-edit"
                onclick={() => assistant.startEdit(entry.key)}
              >
                <Pencil class="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                {m.chat_edit()}
              </Button>
            {/if}
          </div>
        {:else if entry.role === 'assistant'}
          {#if entry.aiOff}
            <div class="space-y-2 rounded-lg border border-border px-4 py-3 text-sm" data-testid="ai-off" role="status">
              <p>{entry.content}</p>
              <a href={resolve('/settings/llm')} class="block w-fit font-medium underline underline-offset-2">{entry.aiOff === 'credit' ? m.chat_ai_credit_link() : m.chat_ai_budget_link()}</a>
            </div>
          {:else if entry.stopped}
            <!-- The person's own Stop (wish c08b7460): a status, not an error to report. -->
            <p class="py-1.5 text-sm text-muted-foreground" role="status" data-testid="assistant-stopped">
              {entry.content}
            </p>
          {:else if entry.failed}
            <ErrorNotice
              class="py-1.5 leading-relaxed wrap-break-word"
              error={entry.content}
              attempted="Answering a message in the assistant chat"
            >
              {#if entry.providerSetup}
                <a
                  href={resolve('/settings/llm')}
                  class="text-xs text-destructive underline underline-offset-2"
                >
                  {m.chat_provider_setup_link()}
                </a>
              {/if}
            </ErrorNotice>
          {:else}
            <div class="min-w-0 py-2 wrap-break-word" data-testid="assistant-reply">
              <ChatMarkdown content={entry.content} />
              {#if entry.usage && entry.usage.modelCalls > 0}
                {@const cost = entry.usage}
                {#if cost.parts && cost.parts.length > 0}
                  <!-- The whole cost (answer, tools, background work); opens into its parts. -->
                  <details class="group/cost mt-1.5 text-xs text-muted-foreground tabular-nums" data-testid="assistant-reply-cost-details">
                    <summary
                      class="inline-flex cursor-pointer list-none items-center gap-0.5 rounded-sm select-none hover:text-foreground [&::-webkit-details-marker]:hidden"
                      title={costTitle(cost)}
                      data-testid="assistant-reply-cost"
                      data-settled={replyCostOpen(cost) ? 'false' : 'true'}
                    >
                      <span><span class="sr-only">{m.chat_reply_cost_sr()} </span>{costLine(cost)}</span>
                      <ChevronRight class="size-3 shrink-0 transition-transform group-open/cost:rotate-90" aria-hidden="true" />
                    </summary>
                    <ul class="mt-1 max-w-xs space-y-0.5 border-l border-border pl-3" aria-label={m.chat_reply_cost_parts_label()}>
                      {#each cost.parts as part (`${part.kind}:${part.key}`)}
                        <li class="flex justify-between gap-4" data-testid="assistant-reply-cost-part" data-kind={part.kind}>
                          <span class="min-w-0 truncate">{replyCostPartLabel(part)}</span>
                          <span>{replyCostAmount(part)}</span>
                        </li>
                      {/each}
                    </ul>
                  </details>
                {:else}
                  <p
                    class="mt-1.5 text-xs text-muted-foreground tabular-nums"
                    title={costTitle(cost)}
                    data-testid="assistant-reply-cost"
                  >
                    <span class="sr-only">{m.chat_reply_cost_sr()} </span>{costLine(cost)}
                  </p>
                {/if}
              {/if}
              {#if chat.continuableKey === entry.key}
                <!-- The question used its budget (the harness said so, wish 8571682b): one click
                     sends the "continue" the person would otherwise type; the reply above says
                     what is done and what is not. -->
                <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="assistant-continue-row">
                  <Button
                    variant="outline"
                    data-testid="assistant-continue"
                    onclick={() => assistant.continueQuestion()}
                  >
                    <Play aria-hidden="true" strokeWidth={1.75} />
                    {m.chat_budget_continue()}
                  </Button>
                  <span class="type-small text-muted-foreground">
                    {entry.budgetEnd === 'cost' ? m.chat_budget_end_cost() : m.chat_budget_end_steps()}
                  </span>
                </div>
              {/if}
            </div>
          {/if}
        {:else if entry.role === 'compaction'}
          <div
            class="flex items-center gap-2 py-2 type-small text-muted-foreground"
            role="note"
            data-testid="assistant-compaction-marker"
          >
            <span class="h-px flex-1 bg-border" aria-hidden="true"></span>
            <span>{m.assistant_compaction_marker()}</span>
            <span class="h-px flex-1 bg-border" aria-hidden="true"></span>
          </div>
        {:else if entry.role === 'reasoning'}
          <ChatReasoningStep content={entry.content} />
        {:else if entry.role === 'approval'}
          {@const approvalId = entry.approvalId}
          <ApprovalCard
            action={entry.action}
            tool={entry.tool}
            status={entry.status}
            canDecide={chat.isAdmin && approvalId !== null}
            deciding={chat.busy || (approvalId !== null && chat.decidingId === approvalId)}
            error={approvalId ? chat.approvalErrors[approvalId] || null : null}
            ondecide={(decision) => {
              if (approvalId) void chat.decideApproval(approvalId, decision)
            }}
          />
        {/if}
        {/if}
      {/each}

      {#if chat.busy}
        <div
          class="mt-1 inline-flex max-w-full items-center gap-2 rounded-full bg-muted px-3 py-1 type-body text-muted-foreground"
          data-testid="assistant-busy"
        >
          <LoaderCircle class="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
          <span class="min-w-0 truncate">{chat.status ?? m.chat_working()}</span>
        </div>
      {/if}
    </div>
    {#if !atEnd}
      <Button
        variant="secondary"
        class="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
        onclick={jumpToEnd}
        data-testid="assistant-jump-to-end"
      >
        <ArrowDown class="size-4" aria-hidden="true" strokeWidth={1.75} />
        {m.chat_jump_to_end()}
      </Button>
    {/if}
    </div>
  {/if}

  <footer class="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
    {#if assistant.editing}
      <div
        class="mb-1.5 flex flex-col gap-0.5 rounded-2xl bg-muted px-3 py-2 text-xs text-muted-foreground"
        data-testid="assistant-editing"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5">
            <Pencil class="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            {m.chat_editing_line()}
          </span>
          <Button
            variant="ghost"
            size="xs"
            class="text-foreground hover:bg-background"
            aria-label={m.chat_cancel_editing()}
            onclick={() => assistant.cancelEdit()}>{m.chat_cancel()}</Button
          >
        </div>
        {#if assistant.editing.missingFiles.length > 0}
          {@const files = assistant.editing.missingFiles}
          <p>
            {files.length === 1
              ? m.chat_reattach_one({ files: files.join(', ') })
              : m.chat_reattach_many({ files: files.join(', ') })}
          </p>
        {/if}
      </div>
    {/if}
    {#if attachments.items.length > 0}
      <ul class="mb-1.5 flex flex-wrap gap-1.5 px-0.5" aria-label={m.chat_files_to_send()}>
        {#each attachments.items as item (item.key)}
          <AttachmentChip
            name={item.name}
            kind={item.status === 'ready' ? item.attachment.kind : null}
            sizeBytes={item.sizeBytes}
            reading={item.status === 'reading'}
            onremove={() => attachments.remove(item.key)}
            testid="assistant-composer-attachment"
          />
        {/each}
      </ul>
    {/if}
    {#if assistant.doorInPanel}
      <div class="mb-1.5"><OneDoorChip door={assistant.door} /></div>
    {/if}
    {#if finding}
      <SpotlightResults {search} listId={resultsId} anchor={boxEl} side="top" onopen={openResult} />
    {/if}
    <div
      bind:this={boxEl}
      data-testid="nucleus-chatbox"
      class="flex flex-row items-end gap-1 rounded-3xl border border-border bg-card p-1.5 shadow-xs transition-colors focus-within:border-foreground/35"
    >
      <input
        bind:this={fileInputEl}
        type="file"
        multiple
        accept={ASSISTANT_ATTACHMENT_ACCEPT}
        class="hidden"
        tabindex="-1"
        aria-hidden="true"
        data-testid="assistant-attach-input"
        onchange={handleFilesChosen}
      />
      <Button
        variant="ghost"
        size="icon"
        class={['shrink-0 text-muted-foreground disabled:cursor-not-allowed', voiceActive && 'hidden']}
        aria-label={m.chat_attach_files()}
        title={m.chat_attach_files_title({ limits: assistantAttachmentLimitsText() })}
        data-testid="assistant-attach"
        onclick={() => fileInputEl?.click()}
      >
        <Paperclip class="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      </Button>
      <GrowingField
        bind:ref={inputEl}
        bind:value={assistant.draft}
        enterkeyhint={touch ? 'enter' : 'send'}
        onkeydown={handleKeydown}
        onpaste={handlePaste}
        placeholder={chat.isNew ? m.chat_bar_placeholder() : m.chat_reply_placeholder()}
        oninput={() => {
          if (chat.isNew) search.input(assistant.draft)
        }}
        aria-controls={finding ? resultsId : undefined}
        aria-activedescendant={finding && search.selected >= 0 ? `${resultsId}-${search.selected}` : undefined}
        aria-label={m.chat_message_label()}
        data-testid="assistant-composer-input"
        class="px-1.5 text-sm outline-none"
        hidden={voiceActive}
        onfocus={() => {
          cursorPlaced = true
          focused = true
        }}
        onblur={() => (focused = false)}
      />
      <div
        class={['flex items-center', voiceActive && 'min-w-0 flex-1']}
        data-testid="assistant-mic"
      >
        <VoiceDictation
          bind:active={voiceActive}
          testid="assistant-voice"
          ontranscript={handleVoiceTranscript}
          onclose={() => void focusField()}
        />
      </div>
      <Button
        type="button"
        onclick={chat.busy && !steerable ? stopClicked : send}
        disabled={chat.busy ? chat.background && !steerable : !canSend}
        aria-label={steerable ? m.chat_steer() : chat.busy ? m.chat_stop() : m.chat_send()}
        title={steerable ? m.chat_steer() : chat.background ? m.chat_background_title() : undefined}
        data-testid="assistant-send"
        size="icon"
        class={['shrink-0', voiceActive && 'hidden']}
      >
        {#if chat.busy && !steerable}
          <Square class="fill-current" strokeWidth={1.75} />
        {:else}
          <ArrowUp strokeWidth={2} />
        {/if}
      </Button>
    </div>
    {#each attachments.errors as message, i (i)}
      <ErrorNotice
        class="mt-1.5 px-1 text-xs"
        testid="assistant-attachment-error"
        error={message}
        attempted="Attaching a file to an assistant message"
      />
    {/each}
    <!-- One row, justify-between (owner 2026-12-20): reading aloud on the left; the approval mode,
         compact and today's spend on the right. The row itself never wraps (a whole group dropping to a
         lone second line read as a broken layout, owner 2026-12-21): when room runs out, the voice label
         takes a second line and the right-hand controls wrap among themselves, still right-aligned. -->
    <div class="mt-2 flex flex-row items-center justify-between gap-2 px-1">
      <VoiceOutputToggle />
      <span class="ml-auto flex min-w-0 flex-row flex-wrap items-center justify-end gap-1.5">
      {#if chat.isAdmin && chat.approvalMode}
        <ApprovalModeSelect
          mode={chat.approvalMode.status === 'ok' ? chat.approvalMode.mode : null}
          save={(mode) => putApprovalMode(assistant.fetch, mode)}
        />
      {/if}
      {#if chat.sessionId && chat.entries.length > 0}
        <Button
          variant="ghost"
          size="xs"
          class="text-muted-foreground"
          title={m.assistant_compact_hint()}
          disabled={chat.busy || chat.compacting}
          onclick={() => void chat.compact()}
          data-testid="assistant-compact"
        >
          {#if chat.compacting}
            <LoaderCircle class="size-3 animate-spin" aria-hidden="true" />
            {m.assistant_compacting()}
          {:else}
            <FoldVertical class="size-3" aria-hidden="true" strokeWidth={1.75} />
            {m.assistant_compact()}
          {/if}
        </Button>
      {/if}
      {#if chat.usage}
        <!-- In a narrow panel the header has no room: the meter sits here instead. -->
        <AiUsagePill usage={chat.usage} testid="assistant-usage-footer" class="@sm:hidden" align="end" side="top" />
      {:else if chat.usageFailed}
        <p class="text-xs text-muted-foreground" data-testid="assistant-usage-failed">
          {m.chat_usage_failed()}
        </p>
      {/if}
      </span>
    </div>
    {#if chat.compactResult === 'nothing_to_compact'}
      <p class="mt-1 px-1 text-xs text-muted-foreground" data-testid="assistant-compact-nothing">
        {m.assistant_compact_nothing()}
      </p>
    {:else if chat.compactResult === 'failed'}
      <ErrorNotice
        class="mt-1 px-1 text-xs"
        testid="assistant-compact-failed"
        error={m.assistant_compact_failed()}
        attempted="Compacting the assistant conversation"
      />
    {/if}
  </footer>
</div>
