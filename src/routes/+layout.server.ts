import type { LayoutServerLoad } from './$types'
import { dbAppearance } from '$lib/server/members/appearance'
import { redirect } from '@sveltejs/kit'
import { eq } from 'drizzle-orm'
import { cookieMaxAge, cookieName } from '$lib/paraglide/runtime'
import { hasCompanyIcons, identityTokens } from '$lib/pwa/identity'
import { getUserRole, isAdminRole } from '$lib/server/auth/user-role'
import { findActiveVisualTokens } from '$lib/server/brand-theme/active-visual-set'
import { brandFontCache, brandFontFaceCss } from '$lib/server/brand-theme/font-cache'
import { brandFontFamilies } from '$lib/brand-theme/font-stack'
import { getDb } from '$lib/server/db'
import { userPreference } from '$lib/server/db/schema'
import { listAuthorLayersForUser } from '$lib/server/memory/authorship'
import { companyIdentity } from '$lib/server/overview/sources'
import { profileGateRedirect } from '$lib/server/profile/gate'

export const load: LayoutServerLoad = async ({ locals, cookies, route, url }) => {
  // P-5 profile gate: no shell page before the profile (first name, last name,
  // picture) is complete. A server redirect, for full loads and client
  // navigations alike; route/url are read only for people it may stop.
  const gate = await profileGateRedirect({
    user: locals.user,
    request: () => ({
      routeId: route?.id ?? null,
      path: `${url?.pathname ?? '/'}${url?.search ?? ''}`,
    }),
    isHarness: async (userId) =>
      (await import('$lib/server/auth/harness-account')).isHarnessUser(userId),
    isDemoGuest: async (userId) =>
      (await import('$lib/server/demo/guest-access-db')).isActiveDemoGuestUser(userId),
  })
  if (gate) throw redirect(303, gate)

  let preferredUiLocale: string | null = null
  let preferredLanguage = 'en'
  let isAdmin = false
  let isOwner = false
  let authorLayers: Awaited<ReturnType<typeof listAuthorLayersForUser>> = []

  if (locals.user) {
    const role = await getUserRole(locals.user.id)
    isAdmin = isAdminRole(role)
    isOwner = role === 'owner'
    authorLayers = await listAuthorLayersForUser(locals.user.id)
    const [pref] = await getDb()
      .select({
        preferredLanguage: userPreference.preferredLanguage,
      })
      .from(userPreference)
      .where(eq(userPreference.userId, locals.user.id))
      .limit(1)

    preferredLanguage = pref?.preferredLanguage ?? 'en'
    const currentCookie = cookies.get(cookieName)
    // The shared demo seat (one teammate for every visitor) speaks each
    // visitor's language — their cookie, set by ?lang= from the website —
    // so one visitor's choice never flips the others' (wish fd96580a); a
    // visitor who brings none sees the company's language.
    const demoGuest = await (
      await import('$lib/server/demo/guest-access-db')
    ).isActiveDemoGuestUser(locals.user.id)
    const language = await import('$lib/server/members/language-db')
    // Wish 1fa4af6f: the member's own choice, else the company's default language.
    preferredUiLocale = demoGuest
      ? (await import('$lib/server/demo/guest-access')).demoGuestUiLocale(
          currentCookie,
          await language.dbLanguageStore.getCompany(),
        )
      : await language.memberUiLocale(locals.user.id)
    if (currentCookie !== preferredUiLocale) {
      cookies.set(cookieName, preferredUiLocale, {
        path: '/',
        maxAge: cookieMaxAge,
        httpOnly: false,
        sameSite: 'lax',
      })
    }
  }

  // Phase-2d M5 (V9): the active visual set's tokens ride every response so
  // the root layout can emit the global :root override. Null = no active set
  // = the app keeps its own style (legit state, never a fallback); every
  // other store failure propagates loud.
  // Wish 95027aca: the person's own light/dark/system choice kept with the
  // account (members.set_my_appearance); null = never chosen, the device keeps its own.
  const [activeVisualSet, company, appearance] = await Promise.all([
    findActiveVisualTokens(),
    companyIdentity(),
    locals.user ? dbAppearance.get(locals.user.id) : Promise.resolve(null),
  ])
  // The first paint adopts the account's theme (hooks.server.ts fills app.html, wish b8ee8878).
  locals.appearance = appearance
  // The installed app's identity (src/lib/pwa/identity.ts): the head links the
  // company's icons — its logo, else its monogram (null = the product's) — and
  // names the home-screen app.
  const identity = identityTokens(
    company.name,
    activeVisualSet?.cssVars ?? null,
    company.logo?.sha256 ?? null,
  )

  return {
    user: locals.user ?? null,
    isAdmin,
    isOwner,
    preferredUiLocale,
    preferredLanguage,
    authorLayers,
    activeVisualSet: activeVisualSet
      ? { cssVars: activeVisualSet.cssVars, darkCssVars: activeVisualSet.darkCssVars }
      : null,
    // The set's fonts as @font-face rules over the box's own copies (never Google).
    brandFontCss: activeVisualSet
      ? await brandFontFaceCss(
          brandFontCache(),
          brandFontFamilies(activeVisualSet.cssVars, activeVisualSet.darkCssVars),
        )
      : '',
    appearance,
    app: { name: identity.name, iconVersion: hasCompanyIcons(identity) ? identity.version : null },
  }
}
