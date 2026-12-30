<script lang="ts" module>
  /** An image or logo of the email asset library, as the builder lists it. */
  export type OwlStudioAsset = { id: string; kind: string; name: string; path: string }
</script>

<script lang="ts">
  import ImagePlus from '@lucide/svelte/icons/image-plus'
  import { Input } from '$lib/components/ui/input'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * An image slot's (or <img>'s) source, the Owlery way: pick a file of the asset library, drop or
   * choose a new one (uploaded to the library, public at once), or type an https URL. Uploads go
   * to /api/mail/asset-upload (email.asset_upload); the parent keeps the asset list.
   */
  let {
    value,
    assets,
    kind = 'image',
    canUpload,
    onpick,
    onuploaded,
    testid = 'owl-asset-picker',
  }: {
    value: string
    assets: OwlStudioAsset[]
    kind?: 'image' | 'logo'
    canUpload: boolean
    onpick: (src: string) => void
    onuploaded: (asset: OwlStudioAsset) => void
    testid?: string
  } = $props()

  let busy = $state(false)
  let failure = $state<string | null>(null)
  let dragging = $state(false)
  let fileInput = $state<HTMLInputElement | null>(null)

  const shown = $derived([...assets].sort((a, b) => (a.kind === kind ? 0 : 1) - (b.kind === kind ? 0 : 1)))

  async function upload(file: File) {
    failure = null
    busy = true
    try {
      const body = new FormData()
      body.append('file', file)
      body.append('kind', kind)
      body.append('name', file.name)
      const res = await fetch('/api/mail/asset-upload', { method: 'POST', body })
      const out = (await res.json().catch(() => null)) as { id?: string; kind?: string; name?: string; path?: string; error?: string } | null
      if (!res.ok || !out?.id || !out.path) {
        failure = out?.error ?? m.email_asset_upload_failed({ status: res.status })
        return
      }
      const asset = { id: out.id, kind: out.kind ?? kind, name: out.name ?? file.name, path: out.path }
      onuploaded(asset)
      onpick(asset.path)
    } finally {
      busy = false
    }
  }

  function onFiles(files: FileList | null | undefined) {
    const file = files?.[0]
    if (file) void upload(file)
  }
</script>

<div class="space-y-2" data-testid={testid}>
  {#if canUpload}
    <div
      role="button"
      tabindex="0"
      class="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-3 text-xs {dragging ? 'border-ring bg-muted/60' : 'border-border text-muted-foreground hover:bg-muted/40'}"
      ondragover={(e) => {
        e.preventDefault()
        dragging = true
      }}
      ondragleave={() => (dragging = false)}
      ondrop={(e) => {
        e.preventDefault()
        dragging = false
        onFiles(e.dataTransfer?.files)
      }}
      onclick={() => fileInput?.click()}
      onkeydown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          fileInput?.click()
        }
      }}
      data-testid={`${testid}-drop`}
    >
      <ImagePlus class="size-4 shrink-0" />
      {busy ? m.email_asset_uploading() : m.email_asset_drop()}
    </div>
    <input
      bind:this={fileInput}
      type="file"
      accept="image/png,image/jpeg,image/gif,image/webp"
      class="hidden"
      onchange={(e) => {
        onFiles(e.currentTarget.files)
        e.currentTarget.value = ''
      }}
    />
  {/if}
  {#if failure}<p class="text-xs text-destructive" role="alert">{failure}</p>{/if}
  {#if shown.length > 0}
    <div class="grid max-h-40 grid-cols-4 gap-1.5 overflow-auto">
      {#each shown as asset (asset.id)}
        <button
          type="button"
          title={asset.name}
          class="aspect-square overflow-hidden rounded-md border bg-white p-0.5 {value === asset.path ? 'border-ring ring-1 ring-ring' : 'border-border hover:border-ring'}"
          onclick={() => onpick(asset.path)}
          data-testid={`${testid}-asset`}
        >
          <img src={asset.path} alt={asset.name} class="h-full w-full object-contain" loading="lazy" />
        </button>
      {/each}
    </div>
  {/if}
  <Input type="url" {value} placeholder="https://" oninput={(e) => onpick(e.currentTarget.value)} class="h-8 text-xs" data-testid={`${testid}-url`} />
</div>
