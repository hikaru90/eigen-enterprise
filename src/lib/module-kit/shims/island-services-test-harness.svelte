<script lang="ts">
  // An island component as module code writes it (§13): the shims stand in for $app/navigation and
  // the bridged presence focus, as the island build maps them.
  import { getPresenceFocus } from './bridges/focus'
  import { afterNavigate, beforeNavigate } from './navigation'
  import { page } from './state'

  const focus = getPresenceFocus()
  let unsaved = $state(false)
  let arrived = $state('')

  beforeNavigate((nav) => {
    if (unsaved) nav.cancel()
  })
  afterNavigate((nav) => {
    arrived = nav.type
  })
</script>

<p data-testid="focus">focus: {focus.item ? focus.item.id : 'none'}</p>
<p data-testid="arrived">arrived: {arrived}</p>
<p data-testid="state">state: {String(page.state.thread ?? 'none')}</p>
<label><input type="checkbox" bind:checked={unsaved} /> Unsaved</label>
<button type="button" onclick={() => focus.set({ kind: 'drive_file', id: 'from-island' })}
  >Open</button
>
