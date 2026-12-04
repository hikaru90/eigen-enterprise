<script lang="ts">
  import File from '@lucide/svelte/icons/file'
  import FileImage from '@lucide/svelte/icons/file-image'
  import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet'
  import FileText from '@lucide/svelte/icons/file-text'
  import Presentation from '@lucide/svelte/icons/presentation'
  import { fileKind } from './composer'

  /** A Drive file's type icon (by media type). */
  let { mime, class: className = 'size-4' }: { mime: string; class?: string } = $props()
  const Icon = $derived(
    { pdf: FileText, doc: FileText, image: FileImage, sheet: FileSpreadsheet, slides: Presentation, file: File }[fileKind(mime)],
  )
</script>

<Icon class={className} aria-hidden="true" />
