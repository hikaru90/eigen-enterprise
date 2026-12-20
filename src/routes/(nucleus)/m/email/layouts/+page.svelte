<script lang="ts">
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import BrandTokens from '$lib/components/email/brand-tokens.svelte'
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
</script>

<svelte:head><title>{docTitle(m.email_layouts_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_layouts_title()}
  description={m.email_layouts_description({ slot: '{{ content }}' })}
/>

<div class="mt-5 grid gap-8 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
  <div class="min-w-0">
    {#if data.email.isAdmin}
      <form
        method="POST"
        action="?/create"
        class="flex max-w-xl flex-wrap items-end gap-3"
        use:enhance
        data-testid="layout-create"
      >
        <div class="grid min-w-56 flex-1 gap-1.5">
          <Label for="layout-name">{m.email_layouts_new()}</Label>
          <Input id="layout-name" name="name" placeholder={m.email_layouts_name_placeholder()} />
        </div>
        <Button type="submit">{m.email_layouts_create()}</Button>
        {#if createError}<ErrorNotice {...createError} class="w-full" />{/if}
      </form>
    {/if}
    {#if data.layouts.length === 0}
      <p class="mt-6 text-sm text-muted-foreground" data-testid="layouts-empty">
        {m.email_layouts_empty()}
      </p>
    {:else}
      <ul
        class="mt-6 divide-y divide-border rounded-lg border border-border"
        data-testid="layouts-list"
      >
        {#each data.layouts as l (l.id)}
          <li>
            <a
              class="flex items-center gap-4 px-4 py-3 hover:bg-muted/50 sm:px-5"
              href={resolve(`/m/email/layouts/${l.id}`)}
              data-testid={`layout-row-${l.name}`}
            >
              <span class="min-w-0 flex-1 truncate text-sm font-medium">{l.name}</span>
              <span class="text-xs text-muted-foreground"
                >{l.format.toUpperCase()} · {l.used === 1 ? m.email_layouts_used_one({ count: l.used }) : m.email_layouts_used_other({ count: l.used })}</span
              >
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  <BrandTokens brand={data.brand} />
</div>
