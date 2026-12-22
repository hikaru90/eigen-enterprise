<script lang="ts">
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const createError = $derived(form?.action === 'create' ? shownErrorOf(form) : null)
</script>

<svelte:head><title>{docTitle(m.email_lists_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_lists_title()}
  description={m.email_lists_description()}
/>
<p class="mt-2 text-sm text-muted-foreground" data-testid="lists-contacts-pointer">
  {m.email_lists_contacts_pointer()}
  <a class="underline underline-offset-2 hover:text-foreground" href={resolve('/m/email/people')}
    >{m.email_contacts()}</a
  >.
</p>

{#if data.email.isAdmin}
  <form
    method="POST"
    action="?/create"
    class="mt-5 flex max-w-2xl flex-wrap items-end gap-3"
    use:enhance
    data-testid="list-create"
  >
    <div class="grid w-16 gap-1.5">
      <Label for="list-emoji">{m.email_list_emoji()}</Label>
      <Input id="list-emoji" name="emoji" maxlength={16} />
    </div>
    <div class="grid min-w-56 flex-1 gap-1.5">
      <Label for="list-name">{m.email_lists_new()}</Label>
      <Input id="list-name" name="name" required placeholder={m.email_lists_name_placeholder()} />
    </div>
    <label class="flex h-8 items-center gap-2 text-sm">
      <Checkbox name="doubleOptIn" data-testid="list-doi" /> {m.email_lists_doi_label()}
    </label>
    <Button type="submit">{m.email_lists_create()}</Button>
    {#if createError}<ErrorNotice {...createError} class="w-full" />{/if}
  </form>
{/if}

{#if data.lists.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="lists-empty">{m.email_lists_empty()}</p>
{:else}
  <ul class="mt-6 divide-y divide-border rounded-lg border border-border" data-testid="lists">
    {#each data.lists as l (l.id)}
      <li>
        <a
          class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5"
          href={resolve(`/m/email/marketing/lists/${l.id}`)}
          data-testid={`list-row-${l.name}`}
        >
          <span class="min-w-0 flex-1 truncate text-sm font-medium">{l.emoji ? `${l.emoji} ` : ''}{l.name}</span>
          <span class="text-xs text-muted-foreground">
            {m.email_lists_subscribed({ count: l.subscribed })}{l.pending
              ? ` · ${m.email_lists_pending({ count: l.pending })}`
              : ''}{l.unsubscribed
              ? ` · ${m.email_lists_unsubscribed({ count: l.unsubscribed })}`
              : ''}{l.doubleOptIn ? ` · ${m.email_lists_doi()}` : ''}
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/if}
