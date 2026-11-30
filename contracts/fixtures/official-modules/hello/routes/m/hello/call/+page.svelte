<script lang="ts">
  let { data }: { data: { room: string } } = $props()
</script>

<p data-testid="hello-call-tab">In {data.room}, without the shell</p>
