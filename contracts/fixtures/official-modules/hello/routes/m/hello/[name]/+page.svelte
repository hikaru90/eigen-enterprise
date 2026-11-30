<script lang="ts">
  let { data }: { data: { text: string } } = $props()
</script>

<p class="text-lg">{data.text}</p>
