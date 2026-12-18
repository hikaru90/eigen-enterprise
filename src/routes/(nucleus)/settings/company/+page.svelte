<script lang="ts">
  import type { PageProps } from './$types'
  import { applyAction, deserialize, enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import {
    bareLogoType,
    isCroppableLogoType,
    LOGO_TYPES,
    MAX_COMPANY_NAME_LENGTH,
    MAX_LOGO_BYTES,
    refuseLogoFile,
  } from '$lib/company/identity'
  import type { LogoCrop } from '$lib/company/logo-crop'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import ModuleEmbed from '$lib/components/module-embed.svelte'
  import LogoCropper from '$lib/components/settings/logo-cropper.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { UI_LOCALE_OPTIONS } from '$lib/i18n/ui-locale'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * Settings → Company: the name and logo at the top left of the app (owner
   * and admins). Saving reloads the page data, so the shell shows the change
   * at once. Brand styles stay in Brand.
   *
   * The logo uploads as soon as a file arrives: picked (the button opens the
   * picker), dropped onto the logo area, or pasted. Drop and paste need no
   * folder access, so they still work when macOS has refused Chrome the
   * Desktop or Documents folder.
   *
   * A PNG, JPEG or WebP is zoomed and positioned in a square frame first
   * (Contribute `8c371cea`); "Save logo" uploads the file with that crop. The
   * server keeps the upload as the original, so "Adjust crop" can change the
   * crop later without uploading again. An SVG uploads as it is.
   *
   * The company language (the default everyone sees) is set here, with the
   * other company-wide settings (it used to sit in Settings → Members).
   */
  let { data, form }: PageProps = $props()

  const name = $derived(data.company.name ?? '')
  const initial = $derived((data.company.name ?? '?').slice(0, 1).toUpperCase())
  const nameResult = $derived(form?.action === 'saveName' ? form : null)
  const logoResult = $derived(
    form?.action === 'uploadLogo' || form?.action === 'recropLogo' || form?.action === 'removeLogo'
      ? form
      : null,
  )
  const languageResult = $derived(form?.action === 'setCompanyLanguage' ? form : null)

  /** What this page knows before the server answers: a file on its way, or why it was not sent. */
  type LogoLocal = { kind: 'uploading'; label: string } | { kind: 'refused'; error: string }
  /** The image being cropped: a file that arrived (not uploaded yet), or the kept original of the current logo. */
  type Cropping = { src: string; file: File | null; crop?: LogoCrop }
  let cropping = $state<Cropping | null>(null)
  let logoLocal = $state<LogoLocal | null>(null)
  let dragging = $state(false)
  let fileInput: HTMLInputElement | undefined = $state()
  const uploading = $derived(logoLocal?.kind === 'uploading')

  const UNREACHABLE = m.settings_company_logo_unreachable()

  /** A picked, dropped or pasted file: refused, cropped first (raster) or uploaded as it is (SVG). */
  function logoArrived(file: File) {
    if (uploading) return
    const refused = refuseLogoFile(file.type, file.size)
    if (refused) {
      logoLocal = { kind: 'refused', error: refused.error }
      return
    }
    if (!isCroppableLogoType(bareLogoType(file.type))) {
      const body = new FormData()
      body.set('logo', file)
      void send('uploadLogo', body, m.settings_company_logo_uploading({ name: file.name }))
      return
    }
    stopCropping()
    logoLocal = null
    cropping = { src: URL.createObjectURL(file), file }
  }

  function stopCropping() {
    if (cropping?.file) URL.revokeObjectURL(cropping.src)
    cropping = null
  }

  async function saveCrop(crop: LogoCrop) {
    if (!cropping) return
    const body = new FormData()
    body.set('crop', JSON.stringify(crop))
    let saved: boolean
    if (cropping.file) {
      body.set('logo', cropping.file)
      saved = await send('uploadLogo', body, m.settings_company_logo_uploading({ name: cropping.file.name }))
    } else {
      saved = await send('recropLogo', body, m.settings_company_logo_saving_crop())
    }
    // A refusal or a lost connection keeps the frame as it was, to try again.
    if (saved) stopCropping()
  }

  function adjustCrop() {
    const original = data.company.logo?.original
    if (!original) return
    stopCropping()
    logoLocal = null
    cropping = { src: original.url, file: null, crop: original.crop }
  }

  /** Posts to the action; true when it saved. */
  async function send(
    action: 'uploadLogo' | 'recropLogo',
    body: FormData,
    label: string,
  ): Promise<boolean> {
    logoLocal = { kind: 'uploading', label }
    let text: string
    try {
      const response = await fetch(`?/${action}`, {
        method: 'POST',
        body,
        headers: { 'x-sveltekit-action': 'true' },
      })
      text = await response.text()
    } catch {
      logoLocal = { kind: 'refused', error: UNREACHABLE }
      return false
    }
    // Same as the default use:enhance: reload the data on success, then show the action's result.
    const result = deserialize(text)
    if (result.type === 'success') await invalidateAll()
    await applyAction(result)
    logoLocal = null
    return result.type === 'success'
  }

  function onPicked(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget
    const file = input.files?.[0]
    // Clear it, so picking the same file again is a change too.
    input.value = ''
    if (file) logoArrived(file)
  }

  function onDragOver(event: DragEvent) {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    dragging = true
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    dragging = false
    const file = event.dataTransfer?.files[0]
    if (file) logoArrived(file)
  }

  /** A pasted file anywhere on the page is a logo, except while typing in a field. */
  function onPaste(event: ClipboardEvent) {
    const target = event.target
    if (
      target instanceof HTMLElement &&
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable)
    ) {
      return
    }
    const file = event.clipboardData?.files[0]
    if (!file) return
    event.preventDefault()
    logoArrived(file)
  }
</script>

<svelte:head>
  <title>{docTitle(m.nav_company())}</title>
</svelte:head>

<svelte:document onpaste={onPaste} />

<h2 class="text-base font-semibold tracking-tight">{m.nav_company_profile()}</h2>
<p class="mt-1 text-sm text-foreground/60">
  {m.settings_company_intro()}
</p>

<div class="mt-8 max-w-2xl space-y-6" data-testid="settings-company">
  <form
    method="post"
    action="?/saveName"
    use:enhance={() =>
      async ({ update }) => {
        await update({ reset: false })
      }}
    class="space-y-3 rounded-lg border border-border p-4"
    data-testid="company-name-form"
  >
    <label class="block space-y-1.5">
      <span class="text-sm font-medium">{m.settings_company_name()}</span>
      <Input
        name="name"
        value={name}
        required
        maxlength={MAX_COMPANY_NAME_LENGTH}
        autocomplete="organization"
        placeholder={m.nav_shell_your_company()}
        data-testid="company-name-input"
      />
    </label>
    <Button type="submit" size="sm" data-testid="company-name-save">{m.settings_company_save_name()}</Button>
    {#if nameResult?.error}
      <ErrorNotice
        class="text-xs"
        error={nameResult.error}
        agent={'agent' in nameResult ? nameResult.agent : null}
        attempted={m.settings_company_save_name_attempted()}
      />
    {:else if nameResult?.ok}
      <p class="text-xs text-foreground/60" role="status">{m.settings_company_saved()}</p>
    {/if}
  </form>

  <section class="space-y-4 rounded-lg border border-border p-4" data-testid="company-logo">
    <div>
      <h3 class="text-sm font-medium">{m.settings_company_logo()}</h3>
      <p class="text-xs text-foreground/60">
        {m.settings_company_logo_help({ kb: MAX_LOGO_BYTES / 1024 })}
      </p>
    </div>
    {#if cropping}
      <LogoCropper
        src={cropping.src}
        crop={cropping.crop}
        busy={uploading}
        onsave={(crop) => void saveCrop(crop)}
        oncancel={stopCropping}
      />
    {/if}
    <div
      role="group"
      aria-label={m.settings_company_logo_drop_label()}
      hidden={cropping !== null}
      class="flex items-center gap-3 rounded-md border border-dashed p-3 {dragging
        ? 'border-ring bg-muted'
        : 'border-border'}"
      ondragover={onDragOver}
      ondragleave={() => (dragging = false)}
      ondrop={onDrop}
      data-testid="company-logo-drop"
    >
      {#if data.company.logo}
        <img
          src={data.company.logo.url}
          alt={m.settings_company_logo_alt()}
          class="size-12 shrink-0 rounded-md border border-border object-contain"
          data-testid="company-logo-preview"
        />
      {:else}
        <span
          class="flex size-12 shrink-0 items-center justify-center rounded-md bg-primary text-lg font-semibold text-primary-foreground"
          aria-hidden="true"
          data-testid="company-logo-initial">{initial}</span
        >
      {/if}
      <div class="min-w-0 flex-1 space-y-1.5">
        <input
          bind:this={fileInput}
          type="file"
          name="logo"
          accept={LOGO_TYPES.join(',')}
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
          onchange={onPicked}
          data-testid="company-logo-file"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={uploading}
          onclick={() => fileInput?.click()}
          data-testid="company-logo-upload"
        >
          {data.company.logo ? m.settings_company_logo_replace() : m.settings_company_logo_upload()}
        </Button>
        <p class="text-xs text-muted-foreground">
          {m.settings_company_logo_drop_hint()}
        </p>
      </div>
    </div>
    {#if data.company.logo && !cropping}
      <div class="flex flex-wrap gap-2">
        {#if data.company.logo.original}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={uploading}
            onclick={adjustCrop}
            data-testid="company-logo-adjust">{m.settings_company_logo_adjust()}</Button
          >
        {/if}
        <form
          method="post"
          action="?/removeLogo"
          use:enhance={() => {
            // The answer to this click replaces an earlier refusal shown here.
            logoLocal = null
          }}
        >
          <Button
            type="submit"
            size="sm"
            variant="ghost"
            disabled={uploading}
            data-testid="company-logo-remove">{m.settings_company_logo_remove()}</Button
          >
        </form>
      </div>
    {/if}
    {#if logoLocal?.kind === 'uploading'}
      <p class="text-xs text-muted-foreground" role="status" data-testid="company-logo-status">
        {logoLocal.label}
      </p>
    {:else if logoLocal?.kind === 'refused'}
      <ErrorNotice
        class="text-xs"
        error={logoLocal.error}
        attempted={m.settings_company_logo_refused_attempted()}
      />
    {:else if logoResult?.error}
      <ErrorNotice
        class="text-xs"
        error={logoResult.error}
        agent={'agent' in logoResult ? logoResult.agent : null}
        attempted={m.settings_company_logo_attempted()}
      />
    {:else if logoResult?.ok}
      <p class="text-xs text-foreground/60" role="status">
        {logoResult.action === 'removeLogo' ? m.settings_company_logo_removed() : m.settings_company_logo_saved()}
      </p>
    {/if}
    <p class="text-xs text-muted-foreground" data-testid="company-logo-mac-hint">
      {m.settings_company_logo_mac_hint()}
    </p>
  </section>

  <form
    method="post"
    action="?/setCompanyLanguage"
    use:enhance={() =>
      async ({ update }) => {
        await update({ reset: false })
      }}
    class="space-y-3 rounded-lg border border-border p-4"
    data-testid="company-language"
  >
    <div>
      <h3 class="text-sm font-medium">{m.company_language_title()}</h3>
      <p class="text-xs text-foreground/60">{m.company_language_help()}</p>
    </div>
    <div class="flex items-center gap-2">
      <select
        name="locale"
        aria-label={m.company_language_title()}
        class="border border-border bg-background px-2 py-1 text-xs"
        data-testid="company-language-select"
        value={data.companyLanguage ?? 'en'}
      >
        {#each UI_LOCALE_OPTIONS as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
      <Button type="submit" size="sm" data-testid="company-language-save">{m.company_language_save()}</Button>
    </div>
    {#if languageResult?.error}
      <ErrorNotice
        class="text-xs"
        error={languageResult.error}
        agent={'agent' in languageResult ? languageResult.agent : null}
        attempted={m.company_language_attempted()}
      />
    {:else if languageResult?.ok}
      <p class="text-xs text-foreground/60" role="status">{m.settings_company_saved()}</p>
    {/if}
  </form>

  <!-- Traces: the traces module's page (its own route under /settings/company/signals); navigation only. -->
  <a
    href={resolve('/settings/company/signals')}
    class="block space-y-1 rounded-lg border border-border p-4 hover:bg-muted/50"
    data-testid="company-traces-link"
  >
    <span class="text-sm font-medium">{m.settings_company_traces_title()}</span>
    <span class="block text-xs text-muted-foreground">{m.settings_company_traces_blurb()}</span>
  </a>
  <!-- Sharing wishes with the makers: the Make a wish module's embed (contribute.share-settings), owner only. -->
  <ModuleEmbed embed={data.share} />
</div>
