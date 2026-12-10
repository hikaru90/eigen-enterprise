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
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
</script>

<svelte:head><title>{docTitle(m.email_owl_emails_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader title={m.email_owl_emails_title()} description={m.email_owl_emails_description()} />

{#if data.email.isAdmin}
  <form
    method="POST"
    action="?/create"
    class="mt-5 grid max-w-xl gap-3 sm:grid-cols-[1fr_auto] sm:items-end"
    use:enhance
    data-testid="owl-email-create"
  >
    <div class="grid gap-1.5">
      <Label for="owl-email-name">{m.email_owl_emails_new()}</Label>
      <Input id="owl-email-name" name="name" required placeholder={m.email_owl_emails_name_placeholder()} />
    </div>
    <Button type="submit">{m.email_owl_emails_create()}</Button>
    {#if createError}<ErrorNotice {...createError} class="sm:col-span-2" />{/if}
  </form>
{/if}

{#if data.emails.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="owl-emails-empty">{m.email_owl_emails_empty()}</p>
{:else}
  <ul class="mt-6 divide-y divide-border rounded-lg border border-border" data-testid="owl-emails">
    {#each data.emails as e (e.id)}
      <li>
        <a
          class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5"
          href={resolve(`/m/email/marketing/emails/${e.id}`)}
          data-testid={`owl-email-row-${e.name}`}
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{e.name}</span>
            <span class="block truncate text-xs text-muted-foreground">{e.subject}</span>
          </span>
          <span class="text-xs text-muted-foreground">{m.email_edited({ date: when(e.updatedAt) })}</span>
        </a>
      </li>
    {/each}
  </ul>
{/if}
