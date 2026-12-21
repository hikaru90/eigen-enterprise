<script lang="ts">
  import type { PageProps } from './$types'
  import AiUsageOverview from '$lib/components/settings/ai-usage-overview.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  let { data }: PageProps = $props()
</script>

<svelte:head><title>{docTitle(m.settings_section_ai_usage(), m.settings_title())}</title></svelte:head>

<AiUsageOverview overview={data.overview} calls={data.calls} period={data.period} scope={data.scope} />
