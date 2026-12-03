<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Input } from '$lib/components/ui/input'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import AiMark from '$lib/coworkers/ai-mark.svelte'
  import { presenceLabel, type PresenceView } from '$lib/messages/presence'
  import PresenceDot from '$lib/messages/presence-dot.svelte'
  import { m as msg } from '$lib/paraglide/messages.js'
  import { NEW_CONVERSATION_DIALOG_CLASS, NEW_CONVERSATION_DIALOG_STYLE, NEW_CONVERSATION_FORM_STYLE, personLabel, toggle, type PickPerson } from './new-conversation'

  /**
   * "New message" (Messages): pick one person, or a few for a group. The page owns the
   * picks and the submit; this keeps the dialog inside the viewport (wish b6c29603).
   */
  let {
    open = $bindable(false),
    dmPeople = $bindable<string[]>([]),
    dmFilter = $bindable(''),
    candidates,
    presenceFor,
    now,
    onsubmit,
    error,
  }: {
    open?: boolean
    dmPeople?: string[]
    dmFilter?: string
    candidates: PickPerson[]
    presenceFor: (id: string) => PresenceView
    now: Date
    onsubmit: (e: SubmitEvent) => void
    error?: Snippet
  } = $props()
</script>

<Dialog.Root bind:open>
  <Dialog.Content class={NEW_CONVERSATION_DIALOG_CLASS}
    style={NEW_CONVERSATION_DIALOG_STYLE} data-testid="messages-dm-dialog">
    <form {onsubmit} class="flex min-w-0 flex-col gap-4"
    style={NEW_CONVERSATION_FORM_STYLE} data-testid="messages-dm-form">
      <Dialog.Header>
        <Dialog.Title>{msg.messages_dm_new()}</Dialog.Title>
        <Dialog.Description>{msg.messages_dm_new_line()}</Dialog.Description>
      </Dialog.Header>
      <Input
        dictation={false}
        bind:value={dmFilter}
        placeholder={msg.messages_dm_search()}
        aria-label={msg.messages_dm_search()}
      />
      <div
        class="flex max-h-60 flex-col gap-0.5 overflow-y-auto rounded-md border border-border p-1.5"
        data-testid="dm-people"
      >
        {#if candidates.length === 0}<p class="p-1 text-xs text-muted-foreground">
            {msg.messages_dm_none()}
          </p>{/if}
        {#each candidates as p (p.id)}
          <label
            class="flex min-w-0 items-center gap-2.5 rounded-md px-1.5 py-1 text-sm hover:bg-foreground/[0.04]"
          >
            <input
              type="checkbox"
              checked={dmPeople.includes(p.id)}
              onchange={() => (dmPeople = toggle(dmPeople, p.id))}
              data-testid="dm-person"
              data-email={p.email}
            />
            <span class="relative shrink-0">
              <UserAvatar name={personLabel(p)} image={p.image ?? null} size="sm" />
              <PresenceDot
                presence={presenceFor(p.id)}
                {now}
                class="absolute -right-1 -bottom-1"
                testid="dm-person-presence"
              />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5 truncate font-medium"
                ><span class="truncate">{personLabel(p)}</span>{#if p.kind === 'coworker'}<AiMark
                    testid="dm-person-ai"
                  />{/if}</span
              >
              <span class="block truncate text-xs text-muted-foreground"
                >{p.kind === 'coworker' ? msg.coworkers_ai_mark_title() : p.email} · {presenceLabel(
                  presenceFor(p.id),
                  now,
                )}</span
              >
            </span>
          </label>
        {/each}
      </div>
      {@render error?.()}
      <Dialog.Footer>
        <Button type="button" variant="outline" onclick={() => (open = false)}>{msg.messages_cancel()}</Button>
        <Button type="submit" disabled={dmPeople.length === 0} data-testid="dm-start">{msg.messages_dm_start()}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
