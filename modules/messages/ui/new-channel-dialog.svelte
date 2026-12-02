<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Dialog from '$lib/components/ui/dialog'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import type { PresenceView } from '$lib/messages/presence'
  import PresenceDot from '$lib/messages/presence-dot.svelte'
  import { NEW_CONVERSATION_DIALOG_CLASS, NEW_CONVERSATION_DIALOG_STYLE, NEW_CONVERSATION_FORM_STYLE, personLabel, toggle, type PickPerson } from './new-conversation'

  /**
   * "New channel" (Messages). The page owns what is picked and what happens on submit;
   * this only lays it out — inside the viewport at every width (wish b6c29603).
   */
  let {
    open = $bindable(false),
    channelName = $bindable(''),
    channelTopic = $bindable(''),
    channelPrivate = $bindable(false),
    channelPeople = $bindable<string[]>([]),
    channelGroups = $bindable<string[]>([]),
    people,
    groups,
    presenceFor,
    now,
    onsubmit,
    error,
  }: {
    open?: boolean
    channelName?: string
    channelTopic?: string
    channelPrivate?: boolean
    channelPeople?: string[]
    channelGroups?: string[]
    people: PickPerson[]
    groups: { id: string; name: string }[]
    presenceFor: (id: string) => PresenceView
    now: Date
    onsubmit: (e: SubmitEvent) => void
    error?: Snippet
  } = $props()
</script>

<Dialog.Root bind:open>
  <Dialog.Content class={NEW_CONVERSATION_DIALOG_CLASS}
    style={NEW_CONVERSATION_DIALOG_STYLE} data-testid="messages-channel-dialog">
    <form {onsubmit} class="flex min-w-0 flex-col gap-4"
    style={NEW_CONVERSATION_FORM_STYLE} data-testid="messages-channel-form">
      <Dialog.Header>
        <Dialog.Title>New channel</Dialog.Title>
        <Dialog.Description>A place for a topic or a team.</Dialog.Description>
      </Dialog.Header>
      <div class="flex flex-col gap-1.5">
        <Label for="channel-name">Name</Label>
        <Input
          id="channel-name"
          bind:value={channelName}
          placeholder="general"
          required
          maxlength={80}
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="channel-topic">Topic (optional)</Label>
        <Input id="channel-topic" bind:value={channelTopic} placeholder="What it's about" />
      </div>
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-1 text-sm font-medium">Who can see it</legend>
        <label class="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="visibility"
            checked={!channelPrivate}
            onchange={() => (channelPrivate = false)}
            data-testid="channel-public"
          />
          <span
            ><span class="font-medium">Everyone</span> — anyone in the company can read and post.</span
          >
        </label>
        <label class="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="visibility"
            checked={channelPrivate}
            onchange={() => (channelPrivate = true)}
            data-testid="channel-private"
          />
          <span
            ><span class="font-medium">Private</span> — only the people and groups you invite.</span
          >
        </label>
      </fieldset>
      {#if channelPrivate}
        <div
          class="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2"
          data-testid="channel-invite"
        >
          {#if groups.length > 0}
            <p class="text-xs font-medium text-muted-foreground">Groups</p>
            {#each groups as g (g.id)}
              <label class="flex min-w-0 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={channelGroups.includes(g.id)}
                  onchange={() => (channelGroups = toggle(channelGroups, g.id))}
                />
                <span class="min-w-0 truncate">{g.name}</span>
              </label>
            {/each}
          {/if}
          <p class="text-xs font-medium text-muted-foreground">People</p>
          {#if people.length === 0}<p class="text-xs text-muted-foreground">
              No one else in the company yet.
            </p>{/if}
          {#each people as p (p.id)}
            <label class="flex min-w-0 items-center gap-2 text-sm" data-testid="channel-invite-person">
              <input
                type="checkbox"
                checked={channelPeople.includes(p.id)}
                onchange={() => (channelPeople = toggle(channelPeople, p.id))}
              />
              <span class="relative shrink-0">
                <UserAvatar name={personLabel(p)} image={p.image ?? null} size="xs" />
                <PresenceDot
                  presence={presenceFor(p.id)}
                  {now}
                  class="absolute -right-1 -bottom-1"
                />
              </span>
              <span class="min-w-0 truncate">{personLabel(p)}</span>
              <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{p.email}</span>
            </label>
          {/each}
        </div>
      {/if}
      {@render error?.()}
      <Dialog.Footer>
        <Button type="button" variant="outline" onclick={() => (open = false)}>Cancel</Button
        >
        <Button type="submit" data-testid="channel-create">Create channel</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
