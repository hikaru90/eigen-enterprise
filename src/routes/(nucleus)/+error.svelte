<script lang="ts">
  import { page } from '$app/state'
  import ErrorPanel from '$lib/components/error-panel.svelte'
  import ModuleOffPage from '$lib/components/page/module-off-page.svelte'
</script>

<!-- Inside the shell group: the (nucleus) layout wraps this in the shell for signed-in users.
     A switched-off module's page (the plugin gate + $lib/server/plugins/page-guard) is its
     switched-off page here, inside the shell, at the module's own URL. -->
{#if page.error?.pluginOff}
  <ModuleOffPage off={page.error.pluginOff} />
{:else}
  <ErrorPanel
    status={page.status}
    message={page.error?.message}
    signedIn={!!page.data.user}
    agent={page.error?.agent ?? null}
  />
{/if}
