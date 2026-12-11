import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { CONTACT_STATUSES, type ContactStatus } from '$lib/server/db/email-contacts.schema'
import { AudienceError } from '../../../../../../../lib/core-modules/email/platform/flows/service'
import { emailPlatform } from '../../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../../access.server'

/**
 * One contact list (Owlery's contact book): its settings and custom fields,
 * its people (search, status filter, pages of 50), adding, editing, importing
 * and removing them, and a copy of the list.
 */
export const load: PageServerLoad = async ({ locals, params, url }) => {
  await requireMember(locals)
  const a = emailPlatform().audience
  const list = await a.getListView(params.id).catch((err: unknown) => {
    if (err instanceof AudienceError) error(404, 'No such list')
    throw err
  })
  const raw = url.searchParams.get('status') ?? ''
  const status = (CONTACT_STATUSES as readonly string[]).includes(raw) ? (raw as ContactStatus) : undefined
  const q = url.searchParams.get('q')?.trim() ?? ''
  const cursor = url.searchParams.get('cursor') ?? undefined
  const page = await a
    .searchContacts({ listId: list.id, ...(status ? { status } : {}), ...(q ? { search: q } : {}), limit: 50, ...(cursor ? { cursor } : {}) })
    .catch((err: unknown) => {
      if (err instanceof AudienceError) error(400, err.message)
      throw err
    })
  return {
    list: {
      id: list.id,
      name: list.name,
      emoji: list.emoji,
      description: list.description,
      doubleOptIn: list.doubleOptIn,
      publicSignup: list.publicSignup,
      fields: list.fields,
      doiTemplateId: list.doiTemplateId,
      total: list.total,
    },
    status: status ?? '',
    q,
    cursor: cursor ?? null,
    nextCursor: page.nextCursor,
    signupUrl: `${url.origin}/mail/subscribe/${list.id}`,
    contacts: page.items.map((c) => ({
      id: c.id,
      email: c.email,
      firstName: c.firstName,
      lastName: c.lastName,
      name: [c.firstName, c.lastName].filter(Boolean).join(' '),
      properties: c.properties,
      status: c.status,
      reason: c.unsubscribeReason,
      expired: a.confirmationExpired(c),
      createdAt: c.createdAt.toISOString(),
    })),
  }
}

/** The list's custom fields from the form (one input per field, named prop:<field>). */
function properties(form: FormData): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of form.entries()) if (k.startsWith('prop:') && typeof v === 'string') out[k.slice(5)] = v.trim()
  return out
}

export const actions: Actions = {
  add: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('add', 'Adding a contact to a list', async () => {
      const props = Object.fromEntries(Object.entries(properties(form)).filter(([, v]) => v !== ''))
      const out = await emailPlatform().audience.addContact(params.id, {
        email: field(form, 'email'),
        firstName: field(form, 'firstName') || null,
        lastName: field(form, 'lastName') || null,
        ...(Object.keys(props).length > 0 ? { properties: props } : {}),
        ...(field(form, 'emailConfirmed') === 'on' ? { emailConfirmed: true } : {}),
      })
      return { email: out.contact.email, status: out.contact.status, created: out.created, doiError: out.doiError }
    })
  },
  contact: async ({ locals, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('contact', 'Changing a person on a contact list', async () => {
      const subscribed = field(form, 'subscribed')
      const c = await emailPlatform().audience.updateContact(field(form, 'id'), {
        email: field(form, 'email'),
        firstName: field(form, 'firstName') || null,
        lastName: field(form, 'lastName') || null,
        properties: properties(form),
        ...(subscribed === 'true' ? { subscribed: true } : subscribed === 'false' ? { subscribed: false } : {}),
      })
      return { email: c.email }
    })
  },
  resend: async ({ locals, request }) => {
    await requireAdmin(locals)
    const id = field(await request.formData(), 'id')
    return act('resend', 'Sending a confirmation mail again', async () => {
      const c = await emailPlatform().audience.resendConfirmation(id)
      return { email: c.email }
    })
  },
  import: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const csv = String((await request.formData()).get('csv') ?? '')
    return act('import', 'Importing contacts into a list', async () => emailPlatform().audience.importContacts(params.id, csv))
  },
  remove: async ({ locals, request }) => {
    await requireAdmin(locals)
    const id = field(await request.formData(), 'id')
    return act('remove', 'Removing a contact from a list', async () => {
      await emailPlatform().audience.removeContact(id)
      return {}
    })
  },
  removeMany: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const ids = (await request.formData()).getAll('ids').filter((v): v is string => typeof v === 'string')
    return act('removeMany', 'Removing people from a contact list', async () => ({
      removed: await emailPlatform().audience.bulkRemoveContacts(params.id, { ids }),
    }))
  },
  settings: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('settings', 'Saving a contact list’s settings', async () => {
      await emailPlatform().audience.updateList(params.id, {
        name: field(form, 'name'),
        emoji: field(form, 'emoji') || null,
        description: field(form, 'description') || null,
        doubleOptIn: field(form, 'doubleOptIn') === 'on',
        publicSignup: field(form, 'publicSignup') === 'on',
        fields: field(form, 'fields')
          .split(/[,\n]/)
          .map((f) => f.trim())
          .filter(Boolean),
      })
      return {}
    })
  },
  duplicate: async ({ locals, params }) => {
    const me = await requireAdmin(locals)
    const out = await act('duplicate', 'Duplicating a contact list', async () => ({
      id: (await emailPlatform().audience.duplicateList(params.id, me.userId)).id,
    }))
    if ('id' in out && typeof out.id === 'string') throw redirect(303, `/m/email/marketing/lists/${out.id}`)
    return out
  },
  delete: async ({ locals, params }) => {
    await requireAdmin(locals)
    await emailPlatform().audience.deleteList(params.id)
    throw redirect(303, '/m/email/marketing/lists')
  },
}
