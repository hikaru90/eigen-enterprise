<script lang="ts">
  import type { PageProps } from '$lib/module-kit/types'
  import type { actions, load } from './+page.server'
  import type { SubmitFunction } from '@sveltejs/kit'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import StatusPill from '$lib/components/page/status-pill.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  /** GitHub repos: paste a read-only token, pick repos, see how each sync went. Admin only. */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  type Feedback = {
    action?: string
    ok?: boolean
    error?: string
    login?: string
    fullName?: string
    status?: string
    copyMode?: 'all' | 'docs'
  }
  const feedback = (action: string): Feedback | null =>
    form && (form as Feedback).action === action ? (form as Feedback) : null
  /** An action's failure as { error, agent } (the server built the agent report). */
  const failure = (action: string) => shownErrorOf(feedback(action))

  const date = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—'
  const time = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : m.modules_repos_not_yet()
  const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const paused = (iso: string | null) => iso !== null && new Date(iso).getTime() > Date.now()

  const NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new'

  /** Unticking deletes the repo's Drive folder: ask first. */
  const confirmToggle =
    (fullName: string, syncing: boolean): SubmitFunction =>
    ({ formElement, cancel }) => {
      if (
        syncing &&
        !confirm(
          m.modules_repos_confirm_stop({ repo: fullName }),
        )
      ) {
        const box = formElement.querySelector('input[type="checkbox"]') as HTMLInputElement | null
        if (box) box.checked = true
        cancel()
      }
    }

  const confirmRemove =
    (login: string, count: number): SubmitFunction =>
    ({ cancel }) => {
      if (
        !confirm(
          count === 0
            ? m.modules_repos_confirm_remove_none({ login })
            : count === 1
              ? m.modules_repos_confirm_remove_one({ login })
              : m.modules_repos_confirm_remove_other({ login, count }),
        )
      )
        cancel()
    }

  /**
   * All files or docs only (plan/github-drive-full-mirror.md §6). Docs only
   * removes every other file from the repo's Drive folder on the next sync,
   * so it asks first; going back to all files removes nothing.
   */
  function changeCopyMode(
    e: Event & { currentTarget: HTMLSelectElement },
    fullName: string,
    branch: string,
    current: 'all' | 'docs',
  ) {
    const select = e.currentTarget
    if (
      select.value === 'docs' &&
      !confirm(
        m.modules_repos_confirm_docs_only({ repo: fullName, branch }),
      )
    ) {
      select.value = current
      return
    }
    select.form?.requestSubmit()
  }

  function submitOnChange(e: Event & { currentTarget: HTMLInputElement }) {
    e.currentTarget.form?.requestSubmit()
  }
</script>

<svelte:head><title>{docTitle(m.modules_repos_title(), m.module_name_drive())}</title></svelte:head>

{#snippet steps()}
  <ol class="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
    <li>
      {m.modules_repos_step_open()}
      <a class="underline" href={NEW_TOKEN_URL} target="_blank" rel="noopener noreferrer"
        >{m.modules_repos_step_open_link()}</a
      >.
    </li>
    <li>
      <span class="text-foreground">{m.modules_repos_step_owner_label()}</span>
      {m.modules_repos_step_owner()}
    </li>
    <li>
      <span class="text-foreground">{m.modules_repos_step_access_label()}</span>
      {m.modules_repos_step_access()}
    </li>
    <li>
      <span class="text-foreground">{m.modules_repos_step_permissions_label()}</span>
      {m.modules_repos_step_permissions()}
    </li>
    <li>{m.modules_repos_step_paste()}</li>
  </ol>
{/snippet}

{#snippet pasteForm(action: string, tokenId: string | null, label: string)}
  <form
    method="POST"
    action={`?/${action}`}
    class="mt-4 flex max-w-2xl flex-wrap items-end gap-3"
    use:enhance
    data-testid={`repos-${action}`}
  >
    {#if tokenId}<input type="hidden" name="tokenId" value={tokenId} />{/if}
    <div class="grid min-w-72 flex-1 gap-1.5">
      <Label for={`token-${action}-${tokenId ?? 'new'}`}>{m.modules_repos_token_label()}</Label>
      <Input
        id={`token-${action}-${tokenId ?? 'new'}`}
        name="token"
        type="password"
        autocomplete="off"
        spellcheck={false}
        required
        placeholder="github_pat_…"
      />
    </div>
    <Button type="submit">{label}</Button>
  </form>
{/snippet}

<PageFrame testid="repos-area">
  <!-- Inside Drive (Drive → GitHub): the rail holds the area's one h1. -->
  <div class="-mt-8">
    <SectionHeader
      title={m.modules_repos_title()}
      description={m.modules_repos_description()}
      testid="repos-header"
    >
      {#snippet actions()}
        <StatusPill label={data.active ? m.modules_repos_active() : m.modules_repos_not_active()} on={data.active} />
      {/snippet}
    </SectionHeader>
  </div>

  {#if data.summaryNoModel}
    <p
      class="mt-4 max-w-2xl rounded-md border border-border px-4 py-3 text-sm"
      role="status"
      data-testid="repos-summary-no-model"
    >
      <span class="font-medium">{m.modules_repos_no_model_title()}</span>
      <span class="text-muted-foreground">
        {m.modules_repos_no_model_body()}
        <a class="underline" href={resolve('/settings/llm')}>{m.modules_repos_no_model_link()}</a
        >.
      </span>
    </p>
  {/if}

  {#if feedback('removeToken')?.ok}
    <p class="mt-4 text-sm text-muted-foreground" role="status">{m.modules_repos_token_removed()}</p>
  {/if}
  {#if failure('removeToken')}
    <ErrorNotice class="mt-4" {...failure('removeToken')!} />
  {/if}

  {#each data.tokens as t (t.id)}
    <section
      class="mt-6 rounded-lg border border-border p-4 sm:p-5"
      data-testid={`repos-token-${t.login}`}
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-base font-semibold">{m.modules_repos_token_of({ login: t.login })}</h2>
          <p class="mt-0.5 text-sm text-muted-foreground" data-testid="repos-token-meta">
            …{t.last4} · {t.expiresAt
              ? m.modules_repos_expires({ date: date(t.expiresAt) })
              : m.modules_repos_no_expiry()} · {m.modules_repos_added({ date: date(t.createdAt) })}
          </p>
        </div>
        <form
          method="POST"
          action="?/removeToken"
          use:enhance={confirmRemove(t.login, t.repos.length)}
        >
          <input type="hidden" name="tokenId" value={t.id} />
          <Button type="submit" variant="ghost" size="sm">{m.modules_repos_remove_token()}</Button>
        </form>
      </div>

      {#if t.lastError}
        <ErrorNotice
          class="mt-3"
          error={t.lastError}
          attempted={`Syncing the GitHub repos of the token of ${t.login} (the last use of the token failed)`}
        />
      {:else if t.expired}
        <ErrorNotice
          class="mt-3"
          error={m.modules_repos_token_expired({ date: date(t.expiresAt) })}
          attempted={`Syncing the GitHub repos of the token of ${t.login} (the token has expired; only a person can paste a new one)`}
        />
      {:else if t.expiresSoon}
        <p class="mt-3 text-sm text-amber-600 dark:text-amber-400" role="status">
          {m.modules_repos_token_expires_soon({ date: date(t.expiresAt) })}
        </p>
      {/if}

      {#if t.repos.length > 0}
        <h3 class="mt-5 text-sm font-medium">{m.modules_repos_syncing()}</h3>
        <ul class="mt-2 divide-y divide-border rounded-md border border-border">
          {#each t.repos as r (r.id)}
            <li
              class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5"
              data-testid={`repos-status-${r.fullName}`}
              data-last-synced={r.lastSyncedAt ?? ''}
            >
              <span class="min-w-0 flex-1 truncate text-sm font-medium">{r.fullName}</span>
              <span class="text-xs text-muted-foreground">
                {m.modules_repos_last_synced({ time: time(r.lastSyncedAt) })}
                {#if paused(r.pausedUntil)}
                  · {m.modules_repos_paused_until({ time: clock(r.pausedUntil!) })}
                {:else}
                  · {m.modules_repos_next({ time: time(r.nextDueAt) })}
                {/if}
              </span>
              <form
                method="POST"
                action="?/setCopyMode"
                use:enhance
                class="flex items-center gap-2"
              >
                <input type="hidden" name="repoId" value={r.repoId} />
                <label for={`copy-mode-${r.id}`} class="text-xs text-muted-foreground">{m.modules_repos_copies()}</label
                >
                <select
                  id={`copy-mode-${r.id}`}
                  name="mode"
                  class="h-8 rounded-md border border-input bg-background px-2 text-sm"
                  value={r.copyMode}
                  onchange={(e) => changeCopyMode(e, r.fullName, r.defaultBranch, r.copyMode)}
                  data-testid={`repos-copy-mode-${r.fullName}`}
                >
                  <option value="all">{m.modules_repos_all_files()}</option>
                  <option value="docs">{m.modules_repos_docs_only()}</option>
                </select>
              </form>
              <form method="POST" action="?/syncNow" use:enhance>
                <input type="hidden" name="sourceId" value={r.id} />
                <Button type="submit" size="sm" variant="outline">{m.modules_repos_sync_now()}</Button>
              </form>
              <p class="w-full text-xs text-muted-foreground">
                {r.copyMode === 'docs'
                  ? m.modules_repos_in_drive_docs({ repo: r.fullName, branch: r.defaultBranch })
                  : m.modules_repos_in_drive_all({ repo: r.fullName, branch: r.defaultBranch })}
              </p>
              {#if r.lastError}
                <ErrorNotice
                  class="w-full text-xs"
                  error={r.lastError}
                  attempted={`Syncing the GitHub repo ${r.fullName} into Drive (the last sync failed)`}
                />
              {/if}
              {#if r.summary.problem?.kind === 'failed'}
                <ErrorNotice
                  class="w-full text-xs"
                  testid="repos-summary-status"
                  error={r.summary.writtenAt
                    ? m.modules_repos_summary_failed_stale({ time: time(r.summary.problem.at), message: r.summary.problem.message })
                    : m.modules_repos_summary_failed_missing({ time: time(r.summary.problem.at), message: r.summary.problem.message })}
                  attempted={`Writing the assistant's summary of the GitHub repo ${r.fullName} after a sync`}
                />
              {:else}
                <p class="w-full text-xs text-muted-foreground" data-testid="repos-summary-status">
                  {#if r.summary.problem?.kind === 'no_model'}
                    {r.summary.writtenAt
                      ? m.modules_repos_summary_no_model_stale({ time: time(r.summary.writtenAt) })
                      : m.modules_repos_summary_no_model_missing()}
                  {:else if r.summary.writtenAt}
                    {m.modules_repos_summary_written({ time: time(r.summary.writtenAt) })}
                  {:else}
                    {m.modules_repos_summary_none()}
                  {/if}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if failure('setCopyMode')}
        <ErrorNotice class="mt-2" {...failure('setCopyMode')!} />
      {:else if feedback('setCopyMode')?.ok}
        <p
          class="mt-2 text-sm text-muted-foreground"
          role="status"
          data-testid="repos-copy-mode-status"
        >
          {feedback('setCopyMode')?.copyMode === 'docs'
            ? m.modules_repos_copy_mode_docs({ repo: feedback('setCopyMode')?.fullName ?? '' })
            : m.modules_repos_copy_mode_all({ repo: feedback('setCopyMode')?.fullName ?? '' })}
        </p>
      {/if}
      {#if failure('syncNow')}
        <ErrorNotice class="mt-2" {...failure('syncNow')!} />
      {:else if feedback('syncNow')?.ok}
        <p class="mt-2 text-sm text-muted-foreground" role="status">
          {feedback('syncNow')?.status === 'queued'
            ? m.modules_repos_syncing_already({ repo: feedback('syncNow')?.fullName ?? '' })
            : m.modules_repos_synced({ repo: feedback('syncNow')?.fullName ?? '' })}
        </p>
      {/if}

      {#if !t.lastError && !t.expired}
        <h3 class="mt-5 text-sm font-medium">{m.modules_repos_visible()}</h3>
        {#if t.visibleError}
          <ErrorNotice class="mt-2" {...t.visibleError} />
        {:else if t.visible.length === 0}
          <p class="mt-2 max-w-2xl text-sm text-muted-foreground" data-testid="repos-none-visible">
            {m.modules_repos_none_visible()}
          </p>
        {:else}
          <p class="mt-1 text-xs text-muted-foreground">
            {m.modules_repos_ticked_hint()}
          </p>
          <ul class="mt-2 divide-y divide-border rounded-md border border-border">
            {#each t.visible as v (v.id)}
              <li class="px-4 py-2">
                <form
                  method="POST"
                  action="?/setRepo"
                  use:enhance={confirmToggle(v.fullName, v.syncing)}
                  class="flex items-center gap-3"
                >
                  <input type="hidden" name="tokenId" value={t.id} />
                  <input type="hidden" name="repoId" value={v.id} />
                  <input type="hidden" name="syncing" value={String(!v.syncing)} />
                  <input
                    id={`repo-${v.id}`}
                    type="checkbox"
                    class="size-4"
                    checked={v.syncing}
                    onchange={submitOnChange}
                    data-testid={`repos-pick-${v.fullName}`}
                  />
                  <label for={`repo-${v.id}`} class="min-w-0 flex-1 truncate text-sm"
                    >{v.fullName}</label
                  >
                  {#if v.private}<span class="text-xs text-muted-foreground">{m.modules_repos_private()}</span>{/if}
                  {#if v.archived}<span class="text-xs text-muted-foreground"
                      >{m.modules_repos_archived()}</span
                    >{/if}
                </form>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
      {#if failure('setRepo')}
        <ErrorNotice class="mt-2" {...failure('setRepo')!} />
      {/if}

      <details class="mt-5">
        <summary class="cursor-pointer text-sm font-medium">{m.modules_repos_replace_token()}</summary>
        <p class="mt-2 text-sm text-muted-foreground">
          {m.modules_repos_replace_hint({ login: t.login })}
        </p>
        {@render steps()}
        {@render pasteForm('replaceToken', t.id, m.modules_repos_replace_token())}
        {#if failure('replaceToken')}
          <ErrorNotice class="mt-2" {...failure('replaceToken')!} />
        {/if}
      </details>
    </section>
  {/each}

  <section class="mt-6" data-testid="repos-add">
    <SectionHeader
      title={data.tokens.length === 0 ? m.modules_repos_connect() : m.modules_repos_add_another()}
      description={m.modules_repos_add_description()}
    />
    {@render steps()}
    {@render pasteForm('addToken', null, m.modules_repos_check_and_save())}
    {#if failure('addToken')}
      <ErrorNotice class="mt-2" {...failure('addToken')!} />
    {:else if feedback('addToken')?.ok}
      <p class="mt-2 text-sm text-muted-foreground" role="status">
        {m.modules_repos_connected({ login: feedback('addToken')?.login ?? '' })}
      </p>
    {/if}
  </section>
</PageFrame>
