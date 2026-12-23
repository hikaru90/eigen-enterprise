import type { Actions, PageServerLoad } from './$types'
import type { ErrorReport } from '$lib/errors/agent-report'
import { inboxDeps } from '../../../../../lib/core-modules/email/inbox/live'
import {
  addAlias,
  assignPersonalMailbox,
  changeMailboxAddress,
  deleteMailbox,
  createSharedMailbox,
  mailboxAdmin,
  readableMailboxes,
  removeAlias,
  setCatchAll,
  setMailboxAi,
  setMailboxDisabled,
  setMailboxOwner,
} from '../../../../../lib/core-modules/email/inbox/service'
import { syncMailReceiving } from '../../../../../lib/core-modules/email/platform/receiving-sync'
import { act, field, receivingReport, requireAdmin, requireMember } from '../access.server'

/**
 * After every successful change the SES receipt rules follow the mailboxes. A
 * failed sync keeps the change; the admin sees Amazon's reason (it is also
 * stored on the receiving state, shown under Setup › Account).
 */
async function synced<T extends Record<string, unknown>>(
  out: T,
): Promise<T & { receivingError?: ErrorReport }> {
  const receivingError = receivingReport(
    await syncMailReceiving(),
    'Syncing the Amazon SES receipt rules after a mailbox change',
  )
  return receivingError ? { ...out, receivingError } : out
}

/**
 * Email settings › Mailboxes (plan/email-inbox.md S1): the owner and admins
 * assign receiving addresses — a personal one per member, shared ones owned by
 * one member or read by a group, aliases, each domain's catch-all — and see counts and sizes, never mail content. A member sees
 * the addresses they read.
 */
export const load: PageServerLoad = async ({ locals }) => {
  const me = await requireMember(locals)
  const deps = await inboxDeps()
  const mine = (await readableMailboxes(deps, me.userId)).map((b) => ({
    id: b.id,
    aiTriage: b.aiTriage,
    aiReplies: b.aiReplies,
    aiSpam: b.aiSpam,
    address: b.address,
    aliases: b.aliases,
    kind: b.kind,
    displayName: b.displayName,
    disabled: b.disabled,
  }))
  return { admin: me.isAdmin ? await mailboxAdmin(deps, me.userId) : null, mine }
}

export const actions: Actions = {
  /** The readers of a mailbox switch its AI help themselves; the owner and admins for any (the service decides). */
  ai: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('ai', 'Changing a mailbox’s AI settings', async () => {
      await setMailboxAi(await inboxDeps(), me.userId, {
        mailboxId: field(form, 'mailboxId'),
        triage: field(form, 'triage') === 'on',
        replies: field(form, 'replies') === 'on',
        spam: field(form, 'spam') === 'on',
      })
      return {}
    })
  },
  assign: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('assign', 'Assigning a personal mailbox', async () => {
      const box = await assignPersonalMailbox(await inboxDeps(), me.userId, {
        memberId: field(form, 'memberId'),
        localPart: field(form, 'localPart'),
        domainId: field(form, 'domainId'),
        displayName: field(form, 'displayName') || null,
      })
      return synced({ address: box.address })
    })
  },
  shared: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('shared', 'Creating a shared mailbox', async () => {
      const ownerId = field(form, 'ownerId')
      const groupId = field(form, 'groupId')
      const box = await createSharedMailbox(await inboxDeps(), me.userId, {
        ...(ownerId ? { ownerId } : {}),
        ...(groupId ? { groupId } : {}),
        localPart: field(form, 'localPart'),
        domainId: field(form, 'domainId'),
        displayName: field(form, 'displayName') || null,
      })
      return synced({ address: box.address })
    })
  },
  setOwner: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('setOwner', 'Changing who owns a shared mailbox', async () => {
      const box = await setMailboxOwner(await inboxDeps(), me.userId, {
        mailboxId: field(form, 'mailboxId'),
        memberId: field(form, 'memberId'),
      })
      return synced({ address: box.address })
    })
  },
  catchAll: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('catchAll', 'Setting a domain’s catch-all mailbox', async () => {
      await setCatchAll(await inboxDeps(), me.userId, {
        domainId: field(form, 'domainId'),
        mailboxId: field(form, 'mailboxId') || null,
      })
      return synced({})
    })
  },
  alias: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('alias', 'Adding an alias to a mailbox', async () => {
      await addAlias(await inboxDeps(), me.userId, {
        mailboxId: field(form, 'mailboxId'),
        localPart: field(form, 'localPart'),
        domainId: field(form, 'domainId'),
      })
      return synced({})
    })
  },
  removeAlias: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('removeAlias', 'Removing an alias from a mailbox', async () => {
      await removeAlias(await inboxDeps(), me.userId, { address: field(form, 'address') })
      return synced({})
    })
  },
  setAddress: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('setAddress', 'Changing a mailbox’s address', async () => {
      const box = await changeMailboxAddress(await inboxDeps(), me.userId, {
        mailboxId: field(form, 'mailboxId'),
        localPart: field(form, 'localPart'),
        domainId: field(form, 'domainId'),
      })
      return synced({ address: box.address })
    })
  },
  deleteMailbox: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('deleteMailbox', 'Deleting a mailbox', async () => {
      const out = await deleteMailbox(await inboxDeps(), me.userId, { mailboxId: field(form, 'mailboxId') })
      return synced({ address: out.address })
    })
  },
  disable: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('disable', 'Disabling a mailbox', async () => {
      await setMailboxDisabled(await inboxDeps(), me.userId, {
        mailboxId: field(form, 'mailboxId'),
        disabled: true,
      })
      return synced({})
    })
  },
  enable: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('enable', 'Enabling a mailbox', async () => {
      await setMailboxDisabled(await inboxDeps(), me.userId, {
        mailboxId: field(form, 'mailboxId'),
        disabled: false,
      })
      return synced({})
    })
  },
}
