<script lang="ts" module>
  export type GitHubConnectStatusView = {
    connected: boolean
    installed: boolean
    appSlug: string | null
    /** Where the owner installs the app or manages its installation on GitHub. */
    manageUrl: string | null
  }
</script>

<script lang="ts">
  /**
   * The GitHub App connection, and nothing else (decision D-W4): create the App
   * from a manifest, install it, see that it is installed. It lives inside the
   * add-an-app flow (/m/website/apps/new) — the App is only for the extras:
   * picking repos without pasting links, and deploying on push.
   */
  import { Badge } from '$lib/components/ui/badge'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { Input } from '$lib/components/ui/input'
  import { Label } from '$lib/components/ui/label'
  import { m } from '$lib/paraglide/messages.js'

  let {
    github,
    manifest,
  }: {
    github: GitHubConnectStatusView
    manifest: { json: string; state: string } | null
  } = $props()

  let githubOrg = $state('')
  const manifestAction = $derived(
    manifest
      ? githubOrg.trim()
        ? `https://github.com/organizations/${encodeURIComponent(githubOrg.trim())}/settings/apps/new?state=${manifest.state}`
        : `https://github.com/settings/apps/new?state=${manifest.state}`
      : '',
  )
</script>

<Card.Root data-testid="github-connect-app">
  <Card.Header>
    <Card.Title>{m.modules_github_title()}</Card.Title>
    <Card.Description>
      {m.modules_github_description()}
    </Card.Description>
  </Card.Header>
  <Card.Content>
    {#if !github.connected && manifest}
      <ol class="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>{m.modules_github_step_connect()}</li>
        <li>{m.modules_github_step_create()}</li>
        <li>
          {m.modules_github_step_install()}
        </li>
        <li>{m.modules_github_step_back()}</li>
      </ol>
      <form method="POST" action={manifestAction} class="mt-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="manifest" value={manifest.json} />
        <Label class="min-w-48 flex-1" for="github-org">
          {m.modules_github_org_label()}
          <Input dictation={false}
            id="github-org"
            bind:value={githubOrg}
            name="org"
            class="mt-1"
            autocomplete="off"
          />
        </Label>
        <Button type="submit" data-testid="github-connect-start">{m.modules_repos_connect()}</Button>
      </form>
    {:else if github.connected && !github.installed}
      <p class="text-sm text-muted-foreground" data-testid="github-app-not-installed">
        {m.modules_github_not_installed_before()} <strong>{github.appSlug}</strong>
        {m.modules_github_not_installed_after()}
        <a class="underline" rel="external" href={github.manageUrl}
          >{m.modules_github_install_link()}</a
        >.
      </p>
    {:else}
      <p
        class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
        data-testid="github-connected"
      >
        <Badge data-testid="github-installed-badge">{m.modules_github_installed()}</Badge>
        <span>
          {m.modules_github_connected_before()} <strong>{github.appSlug}</strong>.</span
        >
      </p>
      {#if github.manageUrl}
        <a
          class="mt-2 inline-block text-sm underline"
          rel="external"
          href={github.manageUrl}
          data-testid="github-manage-link">{m.modules_github_manage()}</a
        >
      {/if}
    {/if}
  </Card.Content>
</Card.Root>
