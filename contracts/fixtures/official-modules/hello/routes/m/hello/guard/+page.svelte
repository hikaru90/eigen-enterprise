<script lang="ts">
  import { afterNavigate, beforeNavigate } from '$app/navigation'
  import { resolve } from '$app/paths'

  // §13: the core router asks this island before it leaves (link, Back, closing the tab).
  let unsaved = $state(false)
  let blocked = $state(0)
  let arrived = $state('')

  beforeNavigate((nav) => {
    if (!unsaved) return
    nav.cancel()
    if (nav.type !== 'leave') blocked += 1
  })
  afterNavigate((nav) => {
    arrived = nav.type
  })
</script>

<p data-testid="hello-guard-arrived">arrived by {arrived || '…'}</p>
<label class="flex items-center gap-2">
  <input type="checkbox" bind:checked={unsaved} />
  Unsaved changes
</label>
<p data-testid="hello-guard-blocked">blocked {blocked}</p>
<a href={resolve('/m/hello')} class="underline">Back to hello</a>
