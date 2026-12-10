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

<svelte:head><title>{docTitle(m.email_templates_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_templates_title()}
  description={m.email_templates_description({ variables: '{{ variables }}' })}
/>

{#if data.email.isAdmin}
  <form
    method="POST"
    action="?/create"
    class="mt-5 grid max-w-3xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
    use:enhance
    data-testid="template-create"
  >
    <div class="grid gap-1.5">
      <Label for="template-name">{m.email_templates_new()}</Label>
      <Input id="template-name" name="name" placeholder={m.email_templates_name_placeholder()} />
    </div>
    <div class="grid gap-1.5">
      <Label for="template-layout">{m.email_layout()}</Label>
      <select
        id="template-layout"
        name="layoutId"
        class="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
      >
        {#each data.layouts as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        <option value="">{m.email_no_layout()}</option>
      </select>
    </div>
    <Button type="submit">{m.email_templates_create()}</Button>
    {#if data.layouts.length === 0}
      <p class="text-xs text-muted-foreground sm:col-span-3">
        {m.email_templates_tip()} <a class="underline underline-offset-4" href={resolve('/m/email/layouts')}
          >{m.email_templates_tip_link()}</a
        > {m.email_templates_tip_after()}
      </p>
    {/if}
    {#if createError}<ErrorNotice {...createError} class="sm:col-span-3" />{/if}
  </form>
{/if}

{#if data.templates.length === 0}
  <p class="mt-6 text-sm text-muted-foreground" data-testid="templates-empty">{m.email_templates_empty()}</p>
{:else}
  <ul
    class="mt-6 divide-y divide-border rounded-lg border border-border"
    data-testid="templates-list"
  >
    {#each data.templates as t (t.id)}
      <li>
        <a
          class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50 sm:px-5"
          href={resolve(t.format === 'owl' ? `/m/email/marketing/emails/${t.id}` : `/m/email/templates/${t.id}`)}
          data-testid={`template-row-${t.name}`}
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{t.name}</span>
            <span class="block truncate text-xs text-muted-foreground">{t.subject}</span>
          </span>
          <span class="text-xs text-muted-foreground"
            >{t.format === 'owl' ? m.email_owl_format() : t.format.toUpperCase()}{t.layout ? ` · ${m.email_templates_in_layout({ layout: t.layout })}` : ''} · {m.email_edited({
              date: when(t.updatedAt),
            })}</span
          >
        </a>
      </li>
    {/each}
  </ul>
{/if}
