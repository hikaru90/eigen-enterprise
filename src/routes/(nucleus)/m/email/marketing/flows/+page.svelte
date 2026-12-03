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
  const createError = $derived(form?.action === 'create' ? shownErrorOf(form) : null)
  const STATUS: Record<string, () => string> = {
    draft: m.email_flow_status_draft,
    active: m.email_flow_status_active,
    paused: m.coworkers_rhythm_paused,
  }
</script>

<svelte:head><title>{docTitle(m.email_flows_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_flows_title()}
  description={m.email_flows_description()}
/>

{#if data.email.isAdmin}
  {#if data.lists.length === 0}
    <p class="mt-5 text-sm text-muted-foreground">
      {m.email_flows_need_list()} <a
        class="underline underline-offset-4"
        href={resolve('/m/email/marketing/lists')}>{m.email_flows_create_list_link()}</a
      > {m.email_mailboxes_first()}
    </p>
  {:else}
    <form
      method="POST"
      action="?/create"
      class="mt-5 grid max-w-3xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      use:enhance
      data-testid="flow-create"
    >
      <div class="grid gap-1.5">
        <Label for="flow-name">{m.email_flows_new()}</Label>
        <Input id="flow-name" name="name" required placeholder={m.email_flows_name_placeholder()} />
      </div>
      <div class="grid gap-1.5">
        <Label for="flow-list">{m.email_flows_trigger_label()}</Label>
        <select
          id="flow-list"
          name="listId"
          class="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
        >
          {#each data.lists as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </div>
      <Button type="submit">{m.email_flows_create()}</Button>
      {#if createError}<ErrorNotice {...createError} class="sm:col-span-3" />{/if}
    </form>
  {/if}
{/if}

{#if data.flows.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="flows-empty">{m.email_flows_empty()}</p>
{:else}
  <ul class="mt-6 divide-y divide-border rounded-lg border border-border" data-testid="flows">
    {#each data.flows as f (f.id)}
      <li>
        <a
          class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5"
          href={resolve(`/m/email/marketing/flows/${f.id}`)}
          data-testid={`flow-row-${f.name}`}
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{f.name}</span>
            <span class="block text-xs text-muted-foreground"
              >{f.trigger ? m.email_flows_when_joins({ list: f.trigger }) : m.email_flows_no_list()} · {m.email_flows_steps({ count: f.steps })}</span
            >
          </span>
          <span class="text-xs text-muted-foreground"
            >{m.email_flows_progress({ active: f.active, completed: f.completed })}</span
          >
          <span
            class="rounded-full border border-border px-2 py-0.5 text-xs font-medium {f.status ===
            'active'
              ? 'border-primary/40'
              : 'text-muted-foreground'}">{STATUS[f.status]?.()}</span
          >
        </a>
      </li>
    {/each}
  </ul>
{/if}
