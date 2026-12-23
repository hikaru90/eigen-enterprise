<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { helpChat } from './help-chat.svelte'

  /**
   * "Help from eigenEnterprise" (plan/phase-support-channels.md): the Support module's widget on the
   * support instance draws the bubble bottom right, to be dragged anywhere; on phones there is no bubble,
   * the menu's Help row opens the chat (data-launcher="menu", help-chat.svelte.ts). No site id: the widget picks the support
   * instance's customers channel by the pass. Loaded once on mount, removed on destroy.
   */
  let { support }: { support: { widgetSrc: string; pass: string; name: string; email: string } } = $props()

  let script: HTMLScriptElement | null = null
  let stopListening = () => {}

  onMount(() => {
    stopListening = helpChat.listen()
    script = document.createElement('script')
    script.src = support.widgetSrc
    script.async = true
    script.dataset.pass = support.pass
    script.dataset.name = support.name
    script.dataset.email = support.email
    script.dataset.launcher = 'menu'
    script.dataset.testid = 'support-widget'
    document.body.appendChild(script)
  })

  onDestroy(() => {
    stopListening()
    script?.remove()
  })
</script>
