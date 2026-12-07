<script lang="ts">
  import type { actions, load } from './+page.server'
  import { onMount } from 'svelte'
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import Eye from '@lucide/svelte/icons/eye'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import Trash from '@lucide/svelte/icons/trash-2'
  import AppStatusDot from '$lib/components/app-status-dot.svelte'
  import CopyButton from '$lib/components/email/copy-button.svelte'
  import HostAddresses from '$lib/components/domains/host-addresses.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Badge } from '$lib/components/ui/badge'
  import { Button, buttonVariants } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { Input } from '$lib/components/ui/input'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import AppBuildForm from '../../../../../components/app-build-form.svelte'
  import AppDeployProgress from '../../../../../components/app-deploy-progress.svelte'
  import AppUsageCard from '../../../../../components/app-usage-card.svelte'
  import { deployModeText } from './deploy-mode'

  let { data, form }: PageProps<typeof load, typeof actions> = $props()
  const formError = $derived(shownErrorOf(form))

  type Busy = 'env' | 'envDelete' | 'secretSet' | 'remove' | 'mailEnable' | 'mailDisable'
  let busy = $state<Busy | null>(null)
  let starting = $state(false)
  let panel = $state<ReturnType<typeof AppDeployProgress> | null>(null)
  let howtoCopied = $state(false)
  let settingsOpen = $state(false)
  onMount(() => {
    const openLinkedSettings = () => {
      if (window.location.hash === '#settings') settingsOpen = true
    }
    openLinkedSettings()
    window.addEventListener('hashchange', openLinkedSettings)
    return () => window.removeEventListener('hashchange', openLinkedSettings)
  })

  /** What goes into the app repo's AGENTS.md: the pinned how-to and the standing rules. */
  const agentsSnippet = $derived(
    [
      '## Sending email',
      'This app runs on eigenEnterprise, which provides email. Read and follow',
      `${data.howtoUrl} — it is the only source of truth for sending email from this app.`,
      'The platform injects EE_API_URL and EE_API_KEY at runtime. Never add API keys,',
      'SMTP settings, or mail libraries (nodemailer, Resend, SendGrid, …) to this repo.',
      'If sending email is not enabled, tell the owner; do not work around it.',
    ].join('\n'),
  )

  async function copyAgentsSnippet() {
    await navigator.clipboard.writeText(agentsSnippet)
    howtoCopied = true
    setTimeout(() => (howtoCopied = false), 2000)
  }

  /** Deploy in the background; the panel polls its progress (started here, from the click). */
  async function deployNow() {
    if (!panel) return
    starting = true
    try {
      await panel.redeploy()
    } finally {
      starting = false
    }
  }

  const track = (what: Busy) => () => {
    busy = what
    return async ({ update }: { update: () => Promise<void> }) => {
      await update()
      busy = null
    }
  }

  /** Values the owner chose to show (per variable, this page view only; never in page data). */
  let revealed = $state<Record<string, string>>({})
  let revealing = $state<string | null>(null)
  let deleting = $state<string | null>(null)

  const reveal = (key: string) => () => {
    revealing = key
    return async ({
      result,
      update,
    }: {
      result: { type: string; data?: Record<string, unknown> }
      update: () => Promise<void>
    }) => {
      revealing = null
      if (result.type === 'success' && typeof result.data?.value === 'string')
        revealed = { ...revealed, [key]: result.data.value }
      else await update()
    }
  }
  const hide = (key: string) => {
    const { [key]: _gone, ...rest } = revealed
    revealed = rest
  }

  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString() : m.website_app_never()

  const kindLabel = $derived(
    data.app.kind === 'web' ? m.website_app_kind_web() : m.website_app_kind_backend(),
  )
  const siteUrl = $derived(data.app.domains.length > 0 ? `https://${data.app.domains[0]}` : null)
</script>

<svelte:head><title>{docTitle(data.app.name, m.wish_area_website())}</title></svelte:head>

<div class="min-w-0">
  <a
    href={resolve('/m/website')}
    class="mt-6 inline-block text-xs text-muted-foreground hover:underline"
    data-testid="back-link">{m.website_back_to_apps_arrow()}</a
  >
  <header class="mt-2 flex min-w-0 flex-col gap-3">
    <div class="flex min-w-0 flex-wrap items-center gap-3">
      <h2 class="text-base font-semibold tracking-tight">{data.app.name}</h2>
      <Badge variant="secondary">{kindLabel}</Badge>
      <AppStatusDot status={data.app.status} />
    </div>
    <p class="text-sm break-words text-foreground/60">
      {data.app.repo} · {data.app.branch}{data.app.shortSha ? `@${data.app.shortSha}` : ''} · {m.website_app_last_deploy(
        { when: when(data.app.lastDeployedAt) },
      )}
    </p>
    {#if siteUrl}
      <a
        href={siteUrl}
        class="text-sm break-all underline"
        rel="external noopener noreferrer"
        target="_blank">{siteUrl}</a
      >
    {/if}
    {#if data.app.lastError}
      <ErrorNotice
        class="rounded-lg border px-2.5 py-2"
        title={m.website_app_last_deploy_failed()}
        error={data.app.lastError}
        agent={data.lastDeploy?.agent ?? null}
        attempted={`Deploying the app ${data.app.name}`}
      />
    {/if}
    {#if formError}
      <ErrorNotice
        error={formError.error}
        agent={formError.agent}
        attempted={`Changing the app ${data.app.name}`}
      />
    {:else if form && 'message' in form}
      <p class="text-sm text-foreground/70" role="status">{form.message}</p>
    {/if}
  </header>

  <nav
    class="mt-6 flex gap-4 text-sm text-muted-foreground"
    aria-label={m.website_app_sections_label()}
  >
    <a class="hover:text-foreground" href="#overview">{m.website_app_nav_overview()}</a>
    <a class="hover:text-foreground" href="#settings" onclick={() => (settingsOpen = true)}
      >{m.website_app_settings()}</a
    >
  </nav>

  <Card.Root class="mt-6" id="overview">
    <Card.Header>
      <Card.Title>{m.website_activity_kind_deploy()}</Card.Title>
      <Card.Description>
        <span data-testid="deploy-mode">{deployModeText(data.app)}</span>
        {data.app.contractSource === 'repo'
          ? m.website_app_contract_repo()
          : m.website_app_contract_form()}
        {m.website_app_redeploy_explainer()}
      </Card.Description>
    </Card.Header>
    <Card.Content class="flex flex-col gap-4">
      {#if !data.managed}
        <p class="text-sm text-muted-foreground">
          {m.website_app_server_not_connected()}
          <a class="underline" href={resolve('/m/website/settings')}
            >{m.website_app_view_server_settings()}</a
          >
          {m.website_app_to_resolve_connection()}
        </p>
      {/if}
      <div>
        <Button
          type="button"
          onclick={deployNow}
          disabled={!data.managed || busy !== null || starting}
        >
          {starting ? m.website_starting() : m.website_app_redeploy()}
        </Button>
      </div>
      <AppDeployProgress
        bind:this={panel}
        name={data.app.name}
        initial={data.lastDeploy?.state === 'failed' ? data.lastDeploy : null}
        onlive={() => invalidateAll()}
      />
    </Card.Content>
  </Card.Root>

  <Card.Root class="mt-6">
    <Card.Header>
      <Card.Title>{m.website_app_history_title()}</Card.Title>
    </Card.Header>
    <Card.Content>
      {#if data.app.history.length === 0}
        <p class="text-sm text-muted-foreground">{m.website_app_history_empty()}</p>
      {:else}
        <ul class="flex flex-col gap-1" data-testid="deploy-history">
          {#each data.app.history.slice(0, 30) as e, i (i)}
            <li class="text-xs break-words text-foreground/70">
              <span class="text-muted-foreground">{when(e.time)}</span> · {e.message}
            </li>
          {/each}
        </ul>
      {/if}
    </Card.Content>
  </Card.Root>

  <Card.Root class="mt-6">
    <Card.Header>
      <Card.Title>{m.website_app_logs_title()}</Card.Title>
    </Card.Header>
    <Card.Content>
      {#if data.logsError}
        <ErrorNotice {...data.logsError} />
      {:else}
        <pre
          data-testid="app-logs"
          class="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs whitespace-pre-wrap">{data.logs.join(
            '\n',
          )}</pre>
      {/if}
    </Card.Content>
  </Card.Root>

  <AppUsageCard usage={data.usage} usageError={data.usageError} />

  <details id="settings" bind:open={settingsOpen} class="mt-8 rounded-lg border border-border p-5">
    <summary class="cursor-pointer text-base font-semibold">{m.website_app_settings()}</summary>
    <p class="mt-2 text-sm text-muted-foreground">
      {m.website_app_settings_description()}
    </p>
    <a class="mt-3 inline-block text-sm underline" href={resolve('/m/website/settings')}
      >{m.website_app_settings_server_link()}</a
    >
    <Card.Root class="mt-6" data-testid="app-domains">
      <Card.Header>
        <Card.Title>{m.website_domains()}</Card.Title>
        <Card.Description>
          {m.website_app_domains_description()}
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <HostAddresses
          addresses={data.addresses}
          error={data.addressesError}
          empty={m.website_app_addresses_empty()}
        />
      </Card.Content>
    </Card.Root>

    {#if data.app.contractSource === 'form'}
      <Card.Root class="mt-6">
        <Card.Header>
          <Card.Title>{m.website_build_settings()}</Card.Title>
          <Card.Description>
            {m.website_app_build_settings_description()}
          </Card.Description>
        </Card.Header>
        <Card.Content>
          <form
            method="POST"
            action="?/deploy"
            class="flex flex-col gap-3"
            use:enhance={() => {
              starting = true
              return async ({ result, update }) => {
                await update({ reset: false })
                starting = false
                // Runs in the background: follow it from here (no $effect).
                const started = result.type === 'success' ? result.data : null
                if (started && typeof started.jobId === 'string') void panel?.follow(started.jobId)
              }
            }}
          >
            <AppBuildForm
              nodeVersions={data.nodeVersions}
              initial={data.contractFields ?? undefined}
              target={{ name: data.app.name }}
            />
            <div>
              <Button type="submit" variant="outline" disabled={busy !== null || starting}>
                {m.website_app_deploy_with_settings()}
              </Button>
            </div>
          </form>
        </Card.Content>
      </Card.Root>
    {/if}

    <Card.Root class="mt-6">
      <Card.Header>
        <Card.Title>{m.website_env_title()}</Card.Title>
        <Card.Description>
          {m.website_env_description()}
        </Card.Description>
      </Card.Header>
      <Card.Content class="flex flex-col gap-3">
        {#if data.secretNames.length === 0}
          <p class="text-sm text-muted-foreground">{m.website_env_empty()}</p>
        {:else}
          <ul class="flex flex-col divide-y divide-border" data-testid="env-names">
            {#each data.secretNames as key (key)}
              <li class="flex flex-col gap-1.5 py-2" data-testid="env-row">
                <div class="flex min-w-0 items-center gap-2">
                  <span class="truncate font-mono text-xs">{key}</span>
                  <CopyButton value={key} label={m.website_env_copy_name({ key })} />
                  {#if data.app.env.includes(key)}
                    <Badge variant="outline">{m.website_env_sealed()}</Badge>
                  {:else}
                    <Badge variant="destructive">{m.website_env_needed_not_set()}</Badge>
                  {/if}
                  <span class="ml-auto flex items-center gap-1">
                    {#if data.app.env.includes(key)}
                      {#if key in revealed}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onclick={() => hide(key)}
                          aria-label={m.website_env_hide_key({ key })}
                        >
                          <EyeOff class="size-3.5" /> {m.website_env_hide()}
                        </Button>
                      {:else}
                        <form method="POST" action="?/envReveal" use:enhance={reveal(key)}>
                          <input type="hidden" name="key" value={key} />
                          <Button
                            type="submit"
                            variant="ghost"
                            size="sm"
                            disabled={revealing !== null}
                            aria-label={m.website_env_show_key({ key })}
                          >
                            <Eye class="size-3.5" />
                            {revealing === key ? m.website_env_showing() : m.website_env_show()}
                          </Button>
                        </form>
                      {/if}
                    {/if}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-destructive hover:text-destructive"
                      disabled={busy !== null}
                      onclick={() => (deleting = key)}
                      aria-label={m.website_env_delete_key({ key })}
                    >
                      <Trash class="size-3.5" />
                    </Button>
                  </span>
                </div>
                {#if key in revealed}
                  <div class="flex min-w-0 items-start gap-1 rounded-md bg-muted px-2 py-1.5">
                    <code
                      class="min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap"
                      data-testid="env-value">{revealed[key]}</code
                    >
                    <CopyButton value={revealed[key]!} label={m.website_env_copy_value({ key })} />
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
        <AlertDialog.Root
          open={deleting !== null}
          onOpenChange={(open) => {
            if (!open) deleting = null
          }}
        >
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title>{m.website_env_delete_title({ key: deleting ?? '' })}</AlertDialog.Title>
              <AlertDialog.Description>
                {m.website_env_delete_body()}
              </AlertDialog.Description>
            </AlertDialog.Header>
            <form
              method="POST"
              action="?/envDelete"
              use:enhance={() => {
                busy = 'envDelete'
                return async ({ update }) => {
                  if (deleting) hide(deleting)
                  deleting = null
                  await update()
                  busy = null
                }
              }}
            >
              <input type="hidden" name="key" value={deleting ?? ''} />
              <AlertDialog.Footer>
                <AlertDialog.Cancel disabled={busy !== null}>{m.website_keep_it()}</AlertDialog.Cancel>
                <AlertDialog.Action type="submit" variant="destructive" disabled={busy !== null}>
                  {busy === 'envDelete' ? m.graph_dialog_deleting() : m.website_env_delete_variable()}
                </AlertDialog.Action>
              </AlertDialog.Footer>
            </form>
          </AlertDialog.Content>
        </AlertDialog.Root>
        <form
          method="POST"
          action="?/env"
          use:enhance={track('env')}
          class="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-start"
          autocomplete="off"
        >
          <Input
            dictation={false}
            name="key"
            required
            placeholder={m.website_env_name_placeholder()}
            aria-label={m.website_env_name_label()}
            class="font-mono text-xs sm:w-56 sm:flex-none"
          />
          <Input
            dictation={false}
            name="value"
            type="password"
            required
            placeholder={m.website_env_value_placeholder()}
            aria-label={m.website_env_value_label()}
            class="flex-1 font-mono text-xs"
          />
          <Button type="submit" variant="outline" disabled={busy !== null}>
            {busy === 'env' ? m.website_saving() : m.website_env_set()}
          </Button>
        </form>
      </Card.Content>
    </Card.Root>

    <Card.Root class="mt-6">
      <Card.Header>
        <Card.Title>{m.wish_area_email()}</Card.Title>
        <Card.Description>
          {m.website_mail_description_before()}
          <code class="font-mono text-xs">app:{data.app.name}</code
          >{m.website_mail_description_middle()}
          <code class="font-mono text-xs">EE_API_KEY</code>{m.website_mail_description_after()}
        </Card.Description>
      </Card.Header>
      <Card.Content class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center gap-3">
          {#if data.app.mail.enabled}
            <Badge>{m.website_mail_on()}</Badge>
            <span class="text-sm">{m.website_mail_can_send()}</span>
            <form method="POST" action="?/mailDisable" use:enhance={track('mailDisable')}>
              <Button type="submit" variant="outline" disabled={busy !== null}>
                {busy === 'mailDisable' ? m.website_mail_turning_off() : m.website_mail_turn_off()}
              </Button>
            </form>
            <form method="POST" action="?/mailEnable" use:enhance={track('mailEnable')}>
              <Button type="submit" variant="ghost" disabled={busy !== null}>
                {busy === 'mailEnable' ? m.website_mail_rotating() : m.website_mail_rotate()}
              </Button>
            </form>
          {:else}
            <Badge variant="outline">{m.website_mail_off()}</Badge>
            <span class="text-sm text-muted-foreground">{m.website_mail_cannot_send()}</span>
            <form method="POST" action="?/mailEnable" use:enhance={track('mailEnable')}>
              <Button type="submit" disabled={busy !== null}>
                {busy === 'mailEnable' ? m.website_mail_turning_on() : m.website_mail_allow()}
              </Button>
            </form>
          {/if}
        </div>
        {#if form && (form.action === 'mailEnable' || form.action === 'mailDisable')}
          {#if formError}
            <ErrorNotice
              error={formError.error}
              agent={formError.agent}
              attempted={`Changing email for ${data.app.name}`}
            />
          {:else if 'message' in form}
            <p class="text-sm">{form.message}</p>
          {/if}
        {/if}
        <div class="flex flex-col gap-2 border-t border-border pt-4">
          <p class="text-sm">
            {m.website_mail_howto_before()}
            <code class="font-mono text-xs">sendMail</code>
            {m.website_mail_howto_function_at()}
            <a
              class="underline"
              href={resolve('/docs/send-mail.md')}
              target="_blank"
              rel="noopener noreferrer">{data.howtoUrl}</a
            >{m.website_mail_howto_put_this()}
            <code class="font-mono text-xs">AGENTS.md</code>:
          </p>
          <pre
            class="overflow-x-auto rounded-[4px] bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{agentsSnippet}</pre>
          <div>
            <Button type="button" variant="outline" size="sm" onclick={copyAgentsSnippet}>
              {howtoCopied ? m.website_copied() : m.website_copy()}
            </Button>
          </div>
        </div>
      </Card.Content>
    </Card.Root>

    <Card.Root class="mt-10 border-red-500/40 dark:border-destructive/35">
      <Card.Header>
        <Card.Title class="text-red-600 dark:text-destructive">{m.website_danger_title()}</Card.Title>
        <Card.Description>
          {m.website_danger_description()}
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <AlertDialog.Root>
          <AlertDialog.Trigger class={buttonVariants({ variant: 'destructive' })}>
            {m.website_danger_remove_trigger()}
          </AlertDialog.Trigger>
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title>{m.website_danger_remove_title({ name: data.app.name })}</AlertDialog.Title>
              <AlertDialog.Description>
                {m.website_danger_remove_body()}
              </AlertDialog.Description>
            </AlertDialog.Header>
            <form method="POST" action="?/remove" use:enhance={track('remove')}>
              <AlertDialog.Footer>
                <AlertDialog.Cancel disabled={busy !== null}>{m.website_keep_it()}</AlertDialog.Cancel>
                <AlertDialog.Action type="submit" variant="destructive" disabled={busy !== null}>
                  {busy === 'remove' ? m.website_danger_removing() : m.website_danger_remove_app()}
                </AlertDialog.Action>
              </AlertDialog.Footer>
            </form>
          </AlertDialog.Content>
        </AlertDialog.Root>
      </Card.Content>
    </Card.Root>
  </details>
</div>
