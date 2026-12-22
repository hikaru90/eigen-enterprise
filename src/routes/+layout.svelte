<script lang="ts">
  import { onMount } from 'svelte'
  import { browser } from '$app/environment'
  import { afterNavigate, beforeNavigate } from '$app/navigation'
  import { base } from '$app/paths'
  import { page, updated } from '$app/state'
  import './layout.css'
  import {
    isPostHogEnabled,
    identify,
    resetPostHog,
    capturePageview,
  } from '$lib/analytics/posthog-client'
  import { fullReloadHref, watchStaleChunks } from '$lib/app-update/detect'
  import { appUpdate, checkUpdated } from '$lib/app-update/state.svelte'
  import favicon from '$lib/assets/favicon.png'
  import { startCaptureQueueRunner } from '$lib/capture/queue'
  import AppUpdatedBanner from '$lib/components/app-updated-banner.svelte'

  // E2E hydration marker: SvelteKit hydration replaces the SSR DOM, wiping values
  // typed into pre-hydration inputs. Tests wait for this flag before interacting.
  onMount(() => {
    document.body.dataset.eigenHydrated = 'true'
  })
  import type { AuthorLayerMeta } from '$lib/graph/graph-author-layers'
  import { localeToAdopt } from '$lib/i18n/ui-locale'
  import { setLocale } from '$lib/paraglide/runtime'
  import { startPushNavigationFromServiceWorker } from '$lib/push/navigation-from-sw'
  import { syncPushSubscriptionOnStart } from '$lib/push/sync'
  import { registerServiceWorker } from '$lib/pwa/register'
  import { initCurrentUserViewStore } from '$lib/stores/current-user-view.svelte'
  import { startThoughtSync } from '$lib/stores/thought-sync'
  import { adoptAccountTheme, startThemeSync } from '$lib/theme/theme'

  let { children } = $props()

  // A new release replaced this tab's build (kit.version polls /_app/version.json):
  // the next in-app navigation is a full page load, so it gets the new build's
  // chunks instead of asking for hashed files that are gone (bug 593f7e08).
  beforeNavigate((nav) => {
    const href = fullReloadHref(nav, updated.current)
    if (href) location.href = href
  })

  const app = $derived((page.data as { app?: { name: string; iconVersion: string | null } }).app)

  const authPaths = new Set(['/login', '/signup'])

  function normalizePathname(pathname: string): string {
    let p = pathname
    if (base && p.startsWith(base)) {
      p = p.slice(base.length) || '/'
    }
    if (p.length > 1 && p.endsWith('/')) {
      p = p.slice(0, -1)
    }
    return p || '/'
  }

  // No chrome here: signed-in pages live in the (nucleus) shell, which carries
  // the navigation and the settings menu; signed-out and public pages stay bare.

  let lastIdentifiedUserId: string | null | undefined = undefined

  function syncPostHogIdentity() {
    if (!browser) return
    const user = (page.data as { user?: { id: string; email?: string; name?: string } | null }).user
    const isAdmin = (page.data as { isAdmin?: boolean }).isAdmin ?? false
    if (user?.id) {
      if (lastIdentifiedUserId === user.id) return
      identify(user.id, { email: user.email, name: user.name, is_admin: isAdmin })
      lastIdentifiedUserId = user.id
    } else if (lastIdentifiedUserId !== null) {
      resetPostHog()
      lastIdentifiedUserId = null
    }
  }

  onMount(() => {
    syncPostHogIdentity()
    const layoutUser = (page.data as { user?: { id: string } | null }).user
    if (layoutUser) {
      const layers = (page.data as { authorLayers?: AuthorLayerMeta[] }).authorLayers ?? []
      initCurrentUserViewStore(layers)
    }

    const posthogReady = isPostHogEnabled()
    if (posthogReady) {
      const initialPath = normalizePathname(page.url.pathname)
      if (!authPaths.has(initialPath)) {
        capturePageview(initialPath)
      }
    }
    afterNavigate((nav) => {
      syncPostHogIdentity()
      const path = normalizePathname(nav.to?.url.pathname ?? page.url.pathname)
      if (!authPaths.has(path)) {
        capturePageview(path)
      }
    })

    const stopPushNavigation = startPushNavigationFromServiceWorker()
    // Any lazy load that fails after an update shows the reload notice app-wide.
    const stopStaleChunkWatch = watchStaleChunks(window, checkUpdated, () => (appUpdate.detected = true))

    if ((page.data as { user?: { id: string } | null }).user) {
      // Re-validate this device's push subscription with the server on every start (src/lib/push/sync.ts).
      void registerServiceWorker()
        .then(() => syncPushSubscriptionOnStart())
        .catch((err) =>
          console.error('[push] re-validating this device’s subscription failed', err),
        )
      startCaptureQueueRunner()
      startThoughtSync()
    }

    // Compare with the language the server rendered in, not getLocale(): the
    // layout load may have just set the cookie, so getLocale() already reads the
    // new language while this page still shows the old one (setLocale would
    // see no change and never reload).
    const adopt = localeToAdopt(
      document.documentElement.lang,
      (page.data as { preferredUiLocale?: string | null }).preferredUiLocale ?? null,
    )
    if (adopt) {
      setLocale(adopt, { reload: false })
      location.reload()
    }

    adoptAccountTheme(
      (page.data as { appearance?: 'light' | 'dark' | 'system' | null }).appearance ?? null,
    )
    const stopThemeSync = startThemeSync()
    return () => {
      stopPushNavigation()
      stopThemeSync()
      stopStaleChunkWatch()
    }
  })
</script>

<svelte:head>
  <title>eigenEnterprise</title>
  <!-- The company's identity (src/lib/pwa/identity.ts): its monogram once it has a name, else the product's. -->
  {#if app?.iconVersion}
    <link
      rel="icon"
      type="image/png"
      sizes="32x32"
      href="/app-icon/favicon-32.png?v={app.iconVersion}"
    />
    <link rel="apple-touch-icon" href="/app-icon/apple-180.png?v={app.iconVersion}" />
  {:else}
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <link rel="icon" href={favicon} />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  {/if}
  {#if app}<meta name="apple-mobile-web-app-title" content={app.name} />{/if}
</svelte:head>

<div class="bg-background min-h-dvh">
  {@render children()}
</div>
<AppUpdatedBanner />
