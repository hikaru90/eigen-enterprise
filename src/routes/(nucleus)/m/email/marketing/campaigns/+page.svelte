<script lang="ts">
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import { Label } from '$lib/components/ui/label'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'
  import { campaignStatusLabel } from './labels'

  let { data, form }: PageProps = $props()
  const createError = $derived(form?.action === 'create' ? shownErrorOf(form) : null)
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<svelte:head><title>{docTitle(m.email_campaigns_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader title={m.email_campaigns_title()} description={m.email_campaigns_description()} />

{#if data.email.isAdmin}
  {#if data.lists.length === 0}
    <p class="mt-5 text-sm text-muted-foreground">
      {m.email_campaigns_need_list()} <a
        class="underline underline-offset-4"
        href={resolve('/m/email/marketing/lists')}>{m.email_flows_create_list_link()}</a
      > {m.email_mailboxes_first()}
    </p>
  {:else}
    <form
      method="POST"
      action="?/create"
      class="mt-5 grid max-w-3xl gap-4"
      use:enhance
      data-testid="campaign-create"
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1.5">
          <Label for="campaign-name">{m.email_campaigns_new()}</Label>
          <Input
            id="campaign-name"
            name="name"
            required
            placeholder={m.email_campaigns_name_placeholder()}
          />
        </div>
        <div class="grid gap-1.5">
          <Label for="campaign-email">{m.email_campaign_field_email()}</Label>
          <NativeSelect
            id="campaign-email"
            name="templateId"
            containerClass="w-full"
          >
            <option value="">{m.email_campaigns_choose_email()}</option>
            {#each data.templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
          </NativeSelect>
        </div>
      </div>
      <fieldset class="grid gap-1.5">
        <legend class="mb-1.5 text-sm font-medium">{m.email_campaign_field_lists()}</legend>
        <div class="flex flex-wrap gap-x-5 gap-y-2">
          {#each data.lists as l (l.id)}
            <label class="flex items-center gap-2 text-sm">
              <Checkbox name="listIds" value={l.id} />
              <span>{l.name}</span>
              <span class="text-xs text-muted-foreground"
                >{m.email_campaigns_row_audience({ count: l.subscribed })}</span
              >
            </label>
          {/each}
        </div>
      </fieldset>
      <div>
        <Button type="submit">{m.email_campaigns_create()}</Button>
      </div>
      {#if createError}<ErrorNotice {...createError} />{/if}
    </form>
  {/if}
{/if}

{#if data.campaigns.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="campaigns-empty">
    {m.email_campaigns_empty()}
  </p>
{:else}
  <ul class="mt-6 divide-y divide-border rounded-lg border border-border" data-testid="campaigns">
    {#each data.campaigns as c (c.id)}
      <li>
        <a
          class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5"
          href={resolve(`/m/email/marketing/campaigns/${c.id}`)}
          data-testid={`campaign-row-${c.name}`}
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{c.name}</span>
            <span class="block truncate text-xs text-muted-foreground"
              >{c.templateName ?? m.email_campaign_no_email()}{c.lists.length > 0
                ? ` → ${c.lists.join(', ')}`
                : ''}</span
            >
          </span>
          <span class="text-xs text-muted-foreground">
            {#if c.status === 'draft'}
              {m.email_campaigns_row_audience({ count: c.stats.total })}
            {:else if c.status === 'scheduled' && c.scheduledAt}
              {m.email_campaign_scheduled_for({ when: when(c.scheduledAt) })}
            {:else}
              {m.email_campaigns_row_progress({
                sent: c.stats.sent,
                total: c.stats.total,
                opened: c.stats.opened,
                clicked: c.stats.clicked,
              })}
            {/if}
          </span>
          <span
            class="rounded-full border border-border px-2 py-0.5 text-xs font-medium {c.status ===
            'running'
              ? 'border-primary/40'
              : c.pausedReason
                ? 'border-destructive/40 text-destructive'
                : 'text-muted-foreground'}"
            data-testid="campaign-status">{campaignStatusLabel(c.status)}</span
          >
        </a>
      </li>
    {/each}
  </ul>
{/if}
