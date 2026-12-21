<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PreparedReply } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import { enhance } from '$app/forms'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * On a mail that needs an answer: the AI's reply. While it is a suggestion (nobody took it up) it
   * lives here only, not in Drafts: "Use reply" makes it a draft and opens it, "Dismiss" lets it go.
   * Once it is a draft: open it or discard it. Nothing here sends.
   */
  let {
    reply,
    href,
    submit,
    busy = false,
  }: { reply: PreparedReply; href: string; submit: SubmitFunction; busy?: boolean } = $props()
</script>

<section
  class="border-t border-border bg-muted/30 px-4 py-3"
  aria-label={reply.suggested ? m.email_reply_suggested() : m.email_reply_ready()}
  data-testid="prepared-reply"
>
  <Heading level={3} as="h4" class="flex flex-wrap items-center gap-2">
    {reply.suggested ? m.email_reply_suggested() : m.email_reply_ready()}
    <span class="rounded-full border border-border px-1.5 py-px text-xs font-normal">{m.email_draft_by_ai()}</span>
  </Heading>
  <p class="mt-0.5 text-xs text-muted-foreground">{reply.suggested ? m.email_reply_suggested_hint() : m.email_reply_ready_hint()}</p>
  <pre class="mt-2 max-h-72 overflow-y-auto font-sans text-sm break-words whitespace-pre-wrap">{reply.text}</pre>
  <div class="mt-3 flex flex-wrap gap-2">
    {#if reply.suggested}
      <form method="POST" action="?/useSuggestion" use:enhance={submit}>
        <input type="hidden" name="draftId" value={reply.draftId} />
        <input type="hidden" name="draftVersion" value={reply.version} />
        <input type="hidden" name="open" value={href} />
        <Button type="submit" disabled={busy} data-testid="prepared-reply-use">{m.email_reply_use()}</Button>
      </form>
      <form method="POST" action="?/dismissSuggestion" use:enhance={submit}>
        <input type="hidden" name="draftId" value={reply.draftId} />
        <input type="hidden" name="draftVersion" value={reply.version} />
        <Button type="submit" variant="ghost" disabled={busy} data-testid="prepared-reply-dismiss">{m.email_reply_dismiss()}</Button>
      </form>
    {:else}
      <Button {href} data-testid="prepared-reply-open">{m.email_reply_open()}</Button>
      <form method="POST" action="?/deleteDraft" use:enhance={submit}>
        <input type="hidden" name="draftId" value={reply.draftId} />
        <input type="hidden" name="draftVersion" value={reply.version} />
        <Button type="submit" variant="ghost" disabled={busy}>{m.email_inbox_compose_discard()}</Button>
      </form>
    {/if}
  </div>
</section>
