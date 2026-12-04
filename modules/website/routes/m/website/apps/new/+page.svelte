<script lang="ts">
  import type { actions, load } from './+page.server'
  import { resolve } from '$app/paths'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import RepoConnectSteps from '../../../../../components/repo-connect-steps.svelte'

  /** /m/website/apps/new — adding an app from a repo (decision D-W4). */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  // A submit that raced hydration (a native POST) still gets its plain
  // sentence back through the form prop — never a silent reload.
  const nativeError = shownErrorOf(form)
</script>

<svelte:head
  ><title>{docTitle(m.website_new_app_title(), m.wish_area_website())}</title></svelte:head
>

<div class="max-w-3xl">
  <a
    href={resolve('/m/website')}
    class="mt-6 inline-block text-xs text-muted-foreground hover:underline"
    data-testid="back-link">{m.website_back_to_apps_arrow()}</a
  >
  <h2 class="mt-2 text-base font-semibold tracking-tight">{m.website_connect_github_repo()}</h2>
  <p class="mt-1 text-sm text-muted-foreground">
    {m.website_new_app_description()}
  </p>

  <div class="mt-8">
    <RepoConnectSteps {data} {nativeError} nativeResult={form} />
  </div>
</div>
