<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import OrgDiagram from '$lib/coworkers/org-diagram.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Company → Org chart: who reports to whom, people and AI co-workers alike (plan/phase-ai-coworkers.md C5),
   * as an organigram like the AI Co-workers page (979238f6); its List toggle keeps the nested list.
   */
  let { data, form }: PageProps = $props()
</script>

<svelte:head>
  <title>{docTitle(m.org_page_title(), m.nav_company())}</title>
</svelte:head>

<div>
  <header class="mb-8">
    <Heading level={2}>{m.org_page_title()}</Heading>
    <p class="mt-1 text-sm text-muted-foreground">
      {data.me.canManage ? m.org_page_intro_admin() : m.org_page_intro_member()}
    </p>
  </header>
  <OrgDiagram people={data.people} me={data.me} {form} />
</div>
