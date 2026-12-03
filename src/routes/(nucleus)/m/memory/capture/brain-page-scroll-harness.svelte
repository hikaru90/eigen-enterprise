<script lang="ts">
  import type { ComponentProps } from 'svelte'
  import { provideAssistant } from '$lib/components/assistant/context'
  import Layout from '../+layout.svelte'
  import Page from './+page.svelte'

  /**
   * Test-only: the Company brain page as the app shell holds it — the shell's content
   * pane (the page scroller, app-shell.svelte `shell-content`) with the memory layout and
   * What the brain knows inside it. The Assistant is off here (the page says so).
   */
  let {
    layoutData,
    pageData,
  }: {
    layoutData: ComponentProps<typeof Layout>['data']
    pageData: ComponentProps<typeof Page>['data']
  } = $props()
  provideAssistant(null)
</script>

<div
  class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain"
  style="height: 100dvh"
  data-testid="shell-content"
>
  <Layout data={layoutData}>
    <Page data={pageData} />
  </Layout>
</div>
