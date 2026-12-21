<script lang="ts">
  import * as Item from '$lib/components/ui/item'
  import { Heading, Text } from '$lib/components/ui/typography'
  import { SearchField } from '$lib/components/ui/search-field'
  /* eslint-disable svelte/no-navigation-without-resolve -- wiki hrefs are built from appHref(), which calls resolve() */
  import type { ActionData, PageData } from './$types'
  import { enhance } from '$app/forms'
  import ChatMarkdown from '$lib/components/chat-markdown.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button, buttonVariants } from '$lib/components/ui/button'
  import { Textarea } from '$lib/components/ui/textarea'
  import { m } from '$lib/paraglide/messages.js'
  import { appHref } from '$lib/shell/href'
  import { docTitle } from '$lib/shell/title'

  /**
   * Company brain › Wiki (owner, 2026-12-10): the company wiki the brain compiles, read-only.
   * Left the index by kind (or search hits), right the page: Markdown with [[slug]] links that open
   * the linked page here and [^item] markers that link to the cited original, then per section its
   * sources, last update, the page's history, and "Correct this page" (brain.wiki_correct).
   */
  let { data, form }: { data: PageData; form: ActionData } = $props()

  const base = appHref('/m/memory/wiki')
  const KIND_LABELS: Record<string, () => string> = {
    company: () => m.brain_wiki_kind_company(),
    project: () => m.brain_wiki_kind_project(),
    outcome: () => m.brain_wiki_kind_outcome(),
    stakeholder: () => m.brain_wiki_kind_stakeholder(),
    topic: () => m.brain_wiki_kind_topic(),
    product: () => m.brain_wiki_kind_product(),
    role: () => m.brain_wiki_kind_role(),
    person: () => m.brain_wiki_kind_person(),
    source: () => m.brain_wiki_kind_source(),
    glossary: () => m.brain_wiki_kind_glossary(),
  }
  const kindLabel = (kind: string) => KIND_LABELS[kind]?.() ?? kind

  function pageHref(slug: string, extra: Record<string, string> = {}) {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- builds one href string, never rendered as state
    const params = new URLSearchParams({ page: slug, ...extra })
    if (data.query) params.set('q', data.query)
    return `${base}?${params.toString()}`
  }

  const fmtDate = (d: Date | string) => new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  const titles = $derived(new Map(data.index.groups.flatMap((g) => g.entries.map((e) => [e.slug, e.title] as const))))

  /** Each cited source once, numbered in order of first citation across the page's sections. */
  const sourceNumbers = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built inside the derived, never mutated after
    const out = new Map<string, { n: number; ref: string }>()
    for (const s of data.page?.sections ?? []) for (const c of s.sources) if (!out.has(c.itemId)) out.set(c.itemId, { n: out.size + 1, ref: c.ref })
    return out
  })

  /** The page's wiki syntax as plain Markdown links: [[slug]] / [[slug|text]] to this page, [^item] to its source. */
  function toMarkdown(body: string): string {
    return body
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_all, slug: string, text?: string) => {
        const s = slug.trim()
        return `[${(text ?? titles.get(s) ?? s).replace(/[[\]]/g, '')}](${pageHref(s)})`
      })
      .replace(/\[\^([^\]]+)\]/g, (_all, id: string) => {
        const src = sourceNumbers.get(id.trim())
        return src ? ` [\\[${src.n}\\]](${src.ref})` : ''
      })
  }

  const body = $derived(data.page ? toMarkdown(data.page.body) : '')
  let correcting = $state(false)
</script>

<svelte:head>
  <title>{docTitle(data.page ? `${data.page.title} · ${m.brain_wiki_title()}` : m.brain_wiki_title())}</title>
</svelte:head>

<div class="grid w-full gap-6 px-4 py-6 sm:px-6 @3xl:grid-cols-[18rem_minmax(0,1fr)]" data-testid="brain-wiki">
  <aside class="flex min-w-0 flex-col gap-4" aria-label={m.brain_wiki_title()}>
    <form method="GET" action={base} class="flex gap-2" role="search">
      {#if data.slug}<input type="hidden" name="page" value={data.slug} />{/if}
      <SearchField containerClass="flex-1" name="q" value={data.query} placeholder={m.brain_wiki_search_placeholder()} aria-label={m.brain_wiki_search_placeholder()} data-testid="brain-wiki-search" />
      <Button type="submit" variant="outline">{m.brain_wiki_search_button()}</Button>
    </form>

    {#if data.hits}
      <div class="flex flex-col gap-1" data-testid="brain-wiki-hits">
        {#each data.hits as hit (hit.slug)}
          <Item.Root size="xs" class={hit.slug === data.slug ? 'bg-muted' : ''}>
            {#snippet child({ props })}
              <a href={pageHref(hit.slug)} aria-current={hit.slug === data.slug ? 'page' : undefined} {...props}>
                <Item.Content class="min-w-0">
                  <Item.Title class="block w-full truncate">{hit.title}</Item.Title>
                  <Item.Description class="truncate">{kindLabel(hit.kind)} · {hit.indexLine}</Item.Description>
                </Item.Content>
              </a>
            {/snippet}
          </Item.Root>
        {:else}
          <p class="text-sm text-muted-foreground">{m.brain_wiki_search_none()}</p>
        {/each}
        <a href={data.slug ? `${base}?page=${encodeURIComponent(data.slug)}` : base} class="mt-1 px-2 text-xs text-muted-foreground underline">{m.brain_wiki_search_clear()}</a>
      </div>
    {:else if data.index.pages === 0}
      <p class="text-sm text-muted-foreground" data-testid="brain-wiki-empty">{m.brain_wiki_empty()}</p>
    {:else}
      <nav class="flex flex-col gap-4" data-testid="brain-wiki-index">
        {#each data.index.groups as group (group.kind)}
          <section>
            <Heading level={3} as="h2" class="mb-1 px-2 tracking-wide text-muted-foreground uppercase">{kindLabel(group.kind)}</Heading>
            <ul class="flex flex-col">
              {#each group.entries as entry (entry.slug)}
                <li>
                  <Item.Root size="xs" class={entry.slug === data.slug ? 'bg-muted font-medium' : ''}>
                    {#snippet child({ props })}
                      <a href={pageHref(entry.slug)} title={entry.indexLine} aria-current={entry.slug === data.slug ? 'page' : undefined} {...props}>
                        <Text truncate>{entry.title}</Text>
                      </a>
                    {/snippet}
                  </Item.Root>
                </li>
              {/each}
            </ul>
          </section>
        {/each}
      </nav>
    {/if}
  </aside>

  <main class="min-w-0">
    {#if data.page}
      {@const p = data.page}
      <article class="rounded-xl border bg-card p-5 sm:p-7" data-testid="brain-wiki-page">
        <header class="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-xs text-muted-foreground">{kindLabel(p.kind)}</p>
            <Heading level={1}>{p.title}</Heading>
            <p class="mt-1 text-xs text-muted-foreground" data-testid="brain-wiki-updated">
              {m.brain_wiki_updated({ date: fmtDate(p.updatedAt), version: String(p.version), count: String(p.sourceCount) })}
            </p>
          </div>
          <div class="flex gap-2">
            {#if data.history}
              <a href={pageHref(p.slug)} class={buttonVariants({ variant: 'outline' })}>{m.brain_wiki_history_back()}</a>
            {:else}
              <a href={pageHref(p.slug, { history: '1' })} class={buttonVariants({ variant: 'outline' })} data-testid="brain-wiki-history-link">{m.brain_wiki_history()}</a>
            {/if}
            <Button variant="outline" onclick={() => (correcting = !correcting)} data-testid="brain-wiki-correct-open">{m.brain_wiki_correct()}</Button>
          </div>
        </header>

        {#if correcting}
          <form
            method="POST"
            action="?/correct"
            class="mb-5 flex flex-col gap-2 rounded-lg bg-muted p-4"
            data-testid="brain-wiki-correct-form"
            use:enhance={() =>
              async ({ result, update }) => {
                await update({ reset: true })
                if (result.type === 'success') correcting = false
              }}
          >
            <input type="hidden" name="slug" value={p.slug} />
            <p class="text-sm text-muted-foreground">{m.brain_wiki_correct_hint()}</p>
            <Textarea name="statement" required maxlength={4000} rows={3} />
            <div class="flex gap-2">
              <Button type="submit">{m.brain_wiki_correct_send()}</Button>
              <Button type="button" variant="ghost" onclick={() => (correcting = false)}>{m.brain_wiki_correct_cancel()}</Button>
            </div>
          </form>
        {/if}
        {#if form && 'corrected' in form && form.corrected === p.slug}
          <p class="mb-4 text-sm text-muted-foreground" data-testid="brain-wiki-correct-done">{m.brain_wiki_correct_done()}</p>
        {:else if form && 'error' in form && form.error}
          <ErrorNotice testid="brain-wiki-correct-error" error={form.error} agent={form.agent} attempted="Correcting a company wiki page on /m/memory/wiki" />
        {/if}

        {#if data.history}
          <ol class="flex flex-col gap-4" data-testid="brain-wiki-history">
            {#each data.history as rev (rev.version)}
              <li class="border-t pt-3">
                <p class="text-xs text-muted-foreground">
                  {m.brain_wiki_revision({ version: String(rev.version), cause: rev.cause, date: fmtDate(rev.createdAt) })}
                </p>
                <details class="mt-1">
                  <summary class="cursor-pointer text-sm">{rev.title}</summary>
                  <ChatMarkdown content={rev.body} class="mt-2" />
                </details>
              </li>
            {:else}
              <li class="text-sm text-muted-foreground">{m.brain_wiki_history_none()}</li>
            {/each}
          </ol>
        {:else}
          <ChatMarkdown content={body} class="wiki-body" />
          {#if p.sections.some((s) => s.sources.length > 0)}
            <section class="mt-6 border-t pt-4" data-testid="brain-wiki-sources">
              <Heading level={2} class="mb-2">{m.brain_wiki_sources()}</Heading>
              {#each p.sections.filter((s) => s.sources.length > 0) as section (section.anchor)}
                <div class="mb-3">
                  <p class="text-xs text-muted-foreground">{section.heading}</p>
                  <ul class="mt-1 flex flex-col gap-0.5">
                    {#each section.sources as src (src.itemId)}
                      <li class="text-sm">
                        <span class="text-muted-foreground">[{sourceNumbers.get(src.itemId)?.n}]</span>
                        <a href={src.ref} class="underline underline-offset-2">{src.title}</a>
                        <span class="text-xs text-muted-foreground">· {src.sourceModule} / {src.sourceKind}</span>
                      </li>
                    {/each}
                  </ul>
                </div>
              {/each}
            </section>
          {/if}
        {/if}
      </article>
    {:else if data.slug}
      <p class="text-sm text-muted-foreground" data-testid="brain-wiki-missing">{m.brain_wiki_page_missing({ slug: data.slug })}</p>
    {/if}
  </main>
</div>
