<script lang="ts">
  import { onDestroy, onMount } from 'svelte'

  /**
   * "Help from eigenEnterprise" (plan/phase-support-channels.md): the Support module's widget on the
   * support instance draws the bubble bottom right. No site id: the widget picks the support
   * instance's customers channel by the pass. Loaded once on mount, removed on destroy.
   */
  let { support }: { support: { widgetSrc: string; pass: string; name: string; email: string } } = $props()

  let script: HTMLScriptElement | null = null

  onMount(() => {
    script = document.createElement('script')
    script.src = support.widgetSrc
    script.async = true
    script.dataset.pass = support.pass
    script.dataset.name = support.name
    script.dataset.email = support.email
    script.dataset.testid = 'support-widget'
    document.body.appendChild(script)
  })

  onDestroy(() => script?.remove())
</script>
