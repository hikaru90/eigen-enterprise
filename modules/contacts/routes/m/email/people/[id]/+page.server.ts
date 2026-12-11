import { redirect } from '@sveltejs/kit'
import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import {
  contactsAction,
  contactsLoad,
  formContactInput,
  formLogInput,
  liveContactsDeps,
  personActor,
} from '../../../../../http'
import {
  contactHistory,
  contactTags,
  deleteContact,
  getContact,
  logContact,
  setShared,
  updateContact,
} from '../../../../../service'

/**
 * /m/email/people/[id]: one person — who can see them, their history
 * (logged contacts and mail you may read), log a contact, edit,
 * share/unshare and delete. A contact you may not see is a 404.
 */
export const load = (async ({ locals, params }) => {
  const actor = personActor(locals.user)
  return contactsLoad(async () => {
    const d = await liveContactsDeps()
    const { timeZoneFor, todayFor } = await import('../../../../../live')
    const [contact, tags, today, timeZone] = await Promise.all([
      getContact(d, actor, params.id),
      contactTags(d, actor),
      todayFor(actor.userId),
      timeZoneFor(actor.userId),
    ])
    const { liveContactMail } = await import('../contact-mail.server')
    const history = await contactHistory(d, actor, contact.id, {
      timeZone,
      mailWith: liveContactMail,
    })
    return { contact, tags, today, history }
  })
}) satisfies PageServerLoad

export const actions = {
  save: async ({ locals, params, request }) => {
    const actor = personActor(locals.user)
    const form = await request.formData()
    return contactsAction(
      'save',
      async () => {
        await updateContact(await liveContactsDeps(), actor, params.id, formContactInput(form))
        return { action: 'save' as const, id: params.id }
      },
      params.id,
    )
  },
  log: async ({ locals, params, request }) => {
    const actor = personActor(locals.user)
    const form = await request.formData()
    return contactsAction(
      'log',
      async () => {
        await logContact(await liveContactsDeps(), actor, params.id, formLogInput(form))
        return { action: 'log' as const, id: params.id }
      },
      params.id,
    )
  },
  share: async ({ locals, params, request }) => {
    const actor = personActor(locals.user)
    const form = await request.formData()
    const value = form.get('shared')
    return contactsAction(
      'share',
      async () => {
        await setShared(
          await liveContactsDeps(),
          actor,
          params.id,
          value === 'true' ? true : value === 'false' ? false : value,
        )
        return { action: 'share' as const, id: params.id }
      },
      params.id,
    )
  },
  delete: async ({ locals, params }) => {
    const actor = personActor(locals.user)
    return contactsAction(
      'delete',
      async () => {
        await deleteContact(await liveContactsDeps(), actor, params.id)
        redirect(303, '/m/email/people')
      },
      params.id,
    )
  },
} satisfies Actions
