<script lang="ts">
  import FocusBadge from '../../../../focus-badge.svelte'
  // A bundled asset (as pdf.js's worker is in Drive): its URL must resolve to where it is served.
  import waveUrl from '../../../../wave.txt?url&no-inline'
</script>

<FocusBadge />
<p data-testid="hello-asset" data-src={waveUrl}>wave</p>
