<script lang="ts">
  import type { PreparedReply } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import { enhance } from '$app/forms'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /** On a mail that needs an answer: the AI's draft to read, open and send, or discard. Nothing here sends. */
  let {
    reply,
    href,
    submit,
    busy = false,
  }: { reply: PreparedReply; href: string; submit: SubmitFunction; busy?: boolean } = $props()
</script>

<section class="border-t border-border bg-muted/30 px-4 py-3" aria-label={m.email_reply_ready()} data-testid="prepared-reply">
  <h4 class="flex flex-wrap items-center gap-2 text-sm font-medium">
    {m.email_reply_ready()}
    <span class="rounded-full border border-border px-1.5 py-px text-xs font-normal">{m.email_draft_by_ai()}</span>
  </h4>
  <p class="mt-0.5 text-xs text-muted-foreground">{m.email_reply_ready_hint()}</p>
  <pre class="mt-2 max-h-72 overflow-y-auto font-sans text-sm break-words whitespace-pre-wrap">{reply.text}</pre>
  <div class="mt-3 flex flex-wrap gap-2">
    <Button {href} size="sm" data-testid="prepared-reply-open">{m.email_reply_open()}</Button>
    <form method="POST" action="?/deleteDraft" use:enhance={submit}>
      <input type="hidden" name="draftId" value={reply.draftId} />
      <input type="hidden" name="draftVersion" value={reply.version} />
      <Button type="submit" size="sm" variant="ghost" disabled={busy}>{m.email_inbox_compose_discard()}</Button>
    </form>
  </div>
</section>
