import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { fail } from '@sveltejs/kit'
import { loadEmbed } from '$lib/module-host/embed'
import { requireCapability } from '$lib/server/auth/require-capability'
import { companyStorage } from '$lib/server/company/live'
import { recropCompanyLogo, uploadCompanyLogo } from '$lib/server/company/logo-actions'
import { removeCompanyLogo, saveCompanyName } from '$lib/server/company/service'
import { companyProfileStore } from '$lib/server/company/store'
import { refusalReport } from '$lib/server/errors/report'
import { companyIdentity } from '$lib/server/overview/sources'
import { humanActor, MemberError } from '$lib/server/members'
import { readCompanyLanguage, setCompanyLanguage } from '$lib/server/members/language'
import { dbLanguageStore } from '$lib/server/members/language-db'

/**
 * Settings → Company (Contribute `6a3b17ba`): the company's name and logo —
 * what the top left of the app shows, and the name every page uses (members,
 * invites, the "not a member" message, the unclaimed page, the installed
 * app). Owner and admins only; the person clicking is the decision. Brand
 * styles stay in Brand.
 *
 * A raster logo (PNG, JPEG, WebP) arrives with the crop the person chose
 * (Contribute `8c371cea`: zoom and position it in a square frame): the logo
 * stored is that crop, and the upload is kept as its original, so "Adjust"
 * can crop it again later. An SVG is kept as drawn.
 *
 * The owner also decides here whether proposals from the Contribute board are
 * shared with the eigenEnterprise makers (plan/contribute-phone-home.md §5):
 * on by default, the exact field list, and where sending stands — the Make a
 * wish module's embed (contribute.share-settings, its own setSharing action).
 *
 * The company language (wish 1fa4af6f) is set here too, with the company-wide
 * settings (moved from Settings → Members, wish 2026-12-18): the same service
 * as members.set_company_language.
 */

const REASON = 'Only the owner or an admin can change the company name and logo.'

/** The crop field as sent (JSON); undefined when it is missing or not JSON. cropLogo checks what it says. */
function parseCrop(raw: FormDataEntryValue | null): unknown {
  if (typeof raw !== 'string' || raw === '') return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

type CompanyAction = 'saveName' | 'uploadLogo' | 'recropLogo' | 'setCompanyLanguage'

const ATTEMPTED: Record<CompanyAction, string> = {
  saveName: 'Saving the company name in Settings → Company',
  uploadLogo: 'Uploading the company logo in Settings → Company',
  recropLogo: 'Cropping the company logo again in Settings → Company',
  setCompanyLanguage: 'Setting the company language in Settings → Company',
}

const WHERE: Record<CompanyAction, string> = {
  saveName: 'saveCompanyName (src/lib/server/company/service.ts)',
  uploadLogo: 'uploadCompanyLogo (src/lib/server/company/logo-actions.ts)',
  recropLogo: 'recropCompanyLogo (src/lib/server/company/logo-actions.ts)',
  setCompanyLanguage: 'setCompanyLanguage (src/lib/server/members/language.ts)',
}

/** A refusal (not an exception): the person's sentence unchanged + the agent half. */
function refuse(status: number, action: CompanyAction, sentence: string, input?: unknown) {
  return fail(status, {
    action,
    ...refusalReport(sentence, {
      attempted: ATTEMPTED[action],
      ...(input !== undefined ? { input } : {}),
      nextSteps: [
        `${WHERE[action]} refused the request before anything was saved; the sentence says why.`,
      ],
    }),
  })
}

export const load: PageServerLoad = async (event) => {
  const { user } = await requireCapability(event.locals, 'company.manage', REASON)
  const [identity, language] = await Promise.all([
    companyIdentity(),
    readCompanyLanguage(await humanActor(user.id), { store: dbLanguageStore }),
  ])
  return {
    company: {
      name: identity.name,
      logo: identity.logo
        ? {
            url: identity.logo.url,
            mime: identity.logo.mime,
            original: identity.logo.original
              ? { url: identity.logo.original.url, crop: identity.logo.original.crop }
              : null,
          }
        : null,
    },
    // The company's default UI language (null: never chosen, so English).
    companyLanguage: language.locale,
    // Sharing proposals with the makers (plan/contribute-phone-home.md §5): the Make a wish module's
    // embed; owner only (its card renders nothing for an admin), its own setSharing action.
    share: await loadEmbed(event, 'contribute.share-settings'),
  }
}

export const actions: Actions = {
  saveName: async ({ locals, request }) => {
    const { user } = await requireCapability(locals, 'company.manage', REASON)
    const form = await request.formData()
    const saved = await saveCompanyName(form.get('name'), user.id, { store: companyProfileStore() })
    if (!saved.ok) return refuse(400, 'saveName', saved.error, { name: form.get('name') })
    return { action: 'saveName', ok: true }
  },
  uploadLogo: async ({ locals, request }) => {
    const { user } = await requireCapability(locals, 'company.manage', REASON)
    const form = await request.formData()
    const file = form.get('logo')
    if (!(file instanceof File) || file.size === 0) {
      return refuse(400, 'uploadLogo', m.settings_company_choose_logo_file())
    }
    const crop = parseCrop(form.get('crop'))
    const saved = await uploadCompanyLogo(
      { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type, crop },
      user.id,
      companyStorage(),
    )
    const fileInput = { name: file.name, type: file.type, size: file.size }
    if (!saved.ok) return refuse(saved.status, 'uploadLogo', saved.error, { file: fileInput, ...(crop === undefined ? {} : { crop }) })
    return { action: 'uploadLogo', ok: true }
  },
  recropLogo: async ({ locals, request }) => {
    const { user } = await requireCapability(locals, 'company.manage', REASON)
    const crop = parseCrop((await request.formData()).get('crop'))
    const saved = await recropCompanyLogo(crop, user.id, companyStorage())
    if (!saved.ok) return refuse(saved.status, 'recropLogo', saved.error, crop === undefined ? undefined : { crop })
    return { action: 'recropLogo', ok: true }
  },
  removeLogo: async ({ locals }) => {
    const { user } = await requireCapability(locals, 'company.manage', REASON)
    await removeCompanyLogo(user.id, companyStorage())
    return { action: 'removeLogo', ok: true }
  },  setCompanyLanguage: async ({ locals, request }) => {
    const { user } = await requireCapability(locals, 'company.manage', REASON)
    const locale = (await request.formData()).get('locale')?.toString()
    if (locale !== 'en' && locale !== 'de') {
      return refuse(400, 'setCompanyLanguage', m.settings_members_pick_language(), { locale })
    }
    try {
      await setCompanyLanguage(await humanActor(user.id), { locale }, { store: dbLanguageStore })
    } catch (err) {
      if (err instanceof MemberError) return refuse(403, 'setCompanyLanguage', err.message, { locale })
      throw err
    }
    return { action: 'setCompanyLanguage', ok: true }
  },
}
