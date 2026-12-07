<script lang="ts">
  import type { PageProps } from './$types'
  import { canOpen } from '$lib/access/capabilities'
  import SecurityChecks from '$lib/components/settings/security-checks.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data, form }: PageProps = $props()
  const error = $derived(shownErrorOf(form))
</script>

<svelte:head>
  <title>{docTitle(m.security_title(), m.settings_title())}</title>
</svelte:head>

<SecurityChecks
  security={data.security}
  canOpenPage={(href) => data.shell != null && canOpen(data.shell.capabilities, href)}
  error={error ? { ...error, checkId: form?.checkId ?? null } : null}
/>
