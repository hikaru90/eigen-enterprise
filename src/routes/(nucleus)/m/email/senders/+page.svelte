<script lang="ts">
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  let busy = $state(false)
  const feedback = (action: string) =>
    form && form.action === action
      ? (form as { ok?: boolean; error?: string; address?: string })
      : null
  const addError = $derived(shownErrorOf(feedback('add')))
  const rowError = $derived(
    shownErrorOf(feedback('makeDefault')) ?? shownErrorOf(feedback('remove')),
  )
</script>

<svelte:head><title>{docTitle(m.email_senders_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_senders_title()}
  description={m.email_senders_description()}
/>

{#if !data.connected}
  <p class="mt-4 text-sm text-muted-foreground">
    {m.email_connect_ses_first()} <a
      class="underline underline-offset-4"
      href={resolve('/m/email/setup')}>{m.email_under_setup_account()}</a
    >.
  </p>
{:else}
  {#if data.email.isAdmin}
    {#if data.domains.length === 0}
      <p class="mt-5 max-w-2xl text-sm text-muted-foreground" data-testid="senders-need-domain">
        {m.email_senders_need_domain()} <a
          class="underline underline-offset-4"
          href={resolve('/m/email/setup')}>{m.email_add_domain_link()}</a
        >.
      </p>
    {:else}
      <form
        method="POST"
        action="?/add"
        class="mt-5 grid max-w-3xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        data-testid="sender-add"
        use:enhance={() => {
          busy = true
          return async ({ update }) => {
            await update()
            busy = false
          }
        }}
      >
        <div class="grid gap-1.5">
          <Label for="sender-address">{m.email_address()}</Label>
          <Input
            id="sender-address"
            name="address"
            type="email"
            required
            placeholder={`hello@${data.domains[0]}`}
            disabled={busy}
          />
        </div>
        <div class="grid gap-1.5">
          <Label for="sender-name">{m.email_senders_name_label()}</Label>
          <Input id="sender-name" name="displayName" placeholder={m.email_senders_name_placeholder()} disabled={busy} />
        </div>
        <Button type="submit" disabled={busy}>{m.email_senders_add()}</Button>
        {#if addError}<ErrorNotice {...addError} class="sm:col-span-3" />{/if}
        <p class="text-xs text-muted-foreground sm:col-span-3">
          {m.email_senders_verified_domains({ domains: data.domains.join(', ') })}
        </p>
      </form>
    {/if}
  {/if}

  {#if rowError}
    <ErrorNotice {...rowError} class="mt-4" />
  {/if}

  <ul
    class="mt-6 divide-y divide-border rounded-lg border border-border"
    data-testid="senders-list"
  >
    {#each data.senders as s (s.address)}
      <li
        class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5"
        data-testid={`sender-row-${s.address}`}
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-medium"
            >{s.displayName ? `${s.displayName} <${s.address}>` : s.address}</span
          >
          <span class="block text-xs text-muted-foreground">
            {s.domainName ? m.email_senders_on_domain({ domain: s.domainName }) : m.email_senders_single_address()}
          </span>
        </span>
        {#if s.isDefault}
          <span
            class="rounded-full border border-primary/40 px-2 py-0.5 text-xs font-medium"
            data-testid="sender-default">{m.email_senders_default()}</span
          >
        {:else if data.email.isAdmin && s.id}
          <form method="POST" action="?/makeDefault" use:enhance>
            <input type="hidden" name="id" value={s.id} />
            <Button type="submit" size="sm" variant="outline">{m.email_senders_make_default()}</Button>
          </form>
          <form method="POST" action="?/remove" use:enhance>
            <input type="hidden" name="id" value={s.id} />
            <Button type="submit" size="sm" variant="ghost" class="text-destructive">{m.coworkers_remove()}</Button>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
{/if}
