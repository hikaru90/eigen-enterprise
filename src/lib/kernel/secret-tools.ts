import { fact } from '$lib/i18n/stored-fact'
import type { ToolContext, ToolDescriptor } from './types'
import { z } from 'zod'
import { SECRET_KINDS, vaultRef, type SecretKind } from '$lib/secrets/refs'
import { secretSlug } from '$lib/secrets/slug'
import { KernelError } from './errors'
import { actsAsMember, isDirectHuman } from './principals'

/**
 * Settings → Passwords and keys: what the secret vault keeps (src/lib/server/secrets). A password or key
 * written to the assistant lands there by itself; here people see which ones they can use, add one, say
 * whose login it is and where, share it and delete it. A value goes into another
 * tool's secret field on this server, or to its owner or an admin who asks to see it (secret_reveal), never
 * to an agent.
 *
 * Who reaches what: the company's owner and admins every entry; everyone else, AI co-workers too, their
 * own and those shared with them. Shared is to use, not to change. The database holds it (row security).
 */
export const KERNEL_SECRET_TOOL_NAMES = [
  'settings.secrets_list',
  'settings.secrets_people',
  'settings.secret_add',
  'settings.secret_reveal',
  'settings.secret_update',
  'settings.secret_share',
  'settings.secret_delete',
] as const

const MODULE_ID = 'kernel'

const personSchema = z.object({ id: z.string(), name: z.string() })

const entrySchema = z.object({
  ref: z.string(),
  kind: z.enum(SECRET_KINDS),
  label: z.string().nullable(),
  username: z.string().nullable(),
  location: z.string().nullable(),
  slug: z.string().nullable(),
  description: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  access: z.enum(['own', 'shared', 'admin']).describe('own: yours. shared: someone shared it with you, to use. admin: someone else’s, yours to use and manage as owner or admin.'),
  owner: personSchema.nullable().describe('Whose it is; null for your own.'),
  sharedWith: z.array(personSchema).describe('Who else may use it; empty when it is only shared with you.'),
})
export type KeptSecret = z.infer<typeof entrySchema>
export type SecretPerson = z.infer<typeof personSchema>

/** Optional everywhere; empty text is the same as none. */
const text = (max: number, what: string) => z.string().trim().max(max).nullable().optional().describe(what)
const detailFields = {
  label: text(80, 'What it is for, in the person’s words.'),
  username: text(200, 'The username or email address that goes with it.'),
  location: text(300, 'The website or app it belongs to.'),
  slug: text(60, 'A short name to tell accounts at one service apart (gmail-onni, gmail-ada); unique among its owner’s.'),
  description: text(1000, 'A note. Never the password itself.'),
}
type Details = Partial<Record<keyof typeof detailFields, string | null>>

const REF = new RegExp(`^secret://(?:${SECRET_KINDS.join('|')})-([0-9a-f]{12})$`)
const ref = z.string().regex(REF, 'a reference as settings.secrets_list shows it')
const idOf = (reference: string) => REF.exec(reference)![1]!

const addInput = z.object({
  ...detailFields,
  // Named `secret` so every log, approval record and error hides it (redactForLog goes by the field's name).
  secret: z.string().min(1).max(16 * 1024),
}).strict()
const updateInput = z.object({ ref, ...detailFields }).strict()
const revealInput = z.object({ ref }).strict()
const deleteInput = z.object({ ref }).strict()
const userIds = z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'an id from settings.secrets_people')).max(200).optional()
const shareInput = z.object({ ref, share_with: userIds, stop_sharing_with: userIds }).strict()

type StoredSecret = {
  id: string
  userId: string
  kind: SecretKind
  label: string | null
  username: string | null
  location: string | null
  slug: string | null
  description: string | null
  sharedWith: string[]
  createdAt: Date
  lastUsedAt: Date | null
}

export type SecretsPort = {
  /** Everything this viewer may use. */
  list(viewerId: string): Promise<StoredSecret[]>
  /** The company's people and AI co-workers this viewer may see. */
  people(viewerId: string): Promise<Array<SecretPerson & { admin: boolean }>>
  add(input: { userId: string; value: string; details: Details }): Promise<string>
  /** The value, for its owner or an admin; null when it is neither theirs nor there. */
  reveal(viewerId: string, id: string): Promise<string | null>
  /** update, share, remove: false when there is none this viewer may change. */
  update(viewerId: string, id: string, details: Details): Promise<boolean>
  share(viewerId: string, id: string, change: { add: string[]; remove: string[] }): Promise<boolean>
  remove(viewerId: string, id: string): Promise<boolean>
}

function requireMember(ctx: ToolContext, tool: string): void {
  if (!actsAsMember(ctx.principal)) throw new KernelError('permission_denied', `${tool} is a member’s own`)
}

function requirePerson(ctx: ToolContext, tool: string): void {
  if (!isDirectHuman(ctx.principal)) {
    throw new KernelError('permission_denied', `${tool} is for the person themself (Settings → Passwords and keys)`)
  }
}

/** The given fields as they are kept: empty is none, the short name in its one spelling. Absent stays absent. */
function kept(input: Details): Details {
  const out: Details = {}
  for (const field of Object.keys(detailFields) as Array<keyof Details>) {
    const typed = input[field]
    if (typed === undefined) continue
    out[field] = typed || null
    if (field === 'slug' && typed) {
      const slug = secretSlug(typed)
      if (!slug) throw new KernelError('invalid_input', 'slug needs at least one letter or digit', { reason: 'slug_empty' })
      out.slug = slug
    }
  }
  return out
}

/** The vault's "short name taken" as an input error the page and the agent can act on. */
async function slugChecked<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (err) {
    if (err instanceof Error && err.name === 'SlugTakenError') {
      throw new KernelError('invalid_input', err.message, { reason: 'slug_taken', slug: (err as Error & { slug: string }).slug })
    }
    throw err
  }
}

const notYours = (reference: string) =>
  new KernelError('invalid_input', `${reference}: no entry you may see or change (settings.secrets_list: access own or admin)`)

export function createSecretTools({ port }: { port: SecretsPort }): ToolDescriptor[] {
  return [
    {
      name: 'settings.secrets_list',
      module: MODULE_ID,
      summary:
        'List the passwords and keys you can use (Settings → Passwords and keys): your own and those shared with you; owner and admins see everyone’s. Each has its ref (secret://…), kind, label, username, location (website or app), slug (short name, like gmail-onni: how people name one of several accounts at one service), description, owner and who it is shared with. Never a value, and an agent cannot read one. To sign in somewhere, pass the ref exactly as written in another tool’s password, key, token or secret field; the value is filled in on the server.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ secrets: z.array(entrySchema) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        requireMember(ctx, 'settings.secrets_list')
        const me = ctx.principal.id
        const [rows, people] = await Promise.all([port.list(me), port.people(me)])
        const isAdmin = people.some((p) => p.id === me && p.admin)
        const person = (id: string): SecretPerson | null => {
          const p = people.find((x) => x.id === id)
          return p ? { id: p.id, name: p.name } : null
        }
        return {
          secrets: rows.map((r): KeptSecret => {
            const access = r.userId === me ? 'own' : isAdmin ? 'admin' : 'shared'
            return {
              ref: vaultRef(r.kind, r.id),
              kind: r.kind,
              label: r.label,
              username: r.username,
              location: r.location,
              slug: r.slug,
              description: r.description,
              createdAt: r.createdAt.toISOString(),
              lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
              access,
              owner: access === 'own' ? null : person(r.userId),
              sharedWith: access === 'shared' ? [] : r.sharedWith.flatMap((id) => person(id) ?? []),
            }
          }),
        }
      },
    },
    {
      name: 'settings.secrets_people',
      module: MODULE_ID,
      summary:
        'List who a kept password or key can be shared with (id, name): the company’s members and AI co-workers without admin rights. Owner and admins are not listed: they can use every entry anyway.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ people: z.array(personSchema) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        requireMember(ctx, 'settings.secrets_people')
        const people = await port.people(ctx.principal.id)
        return { people: people.filter((p) => !p.admin && p.id !== ctx.principal.id).map(({ id, name }) => ({ id, name })) }
      },
    },
    {
      name: 'settings.secret_add',
      module: MODULE_ID,
      summary:
        'Keep a password or key for yourself: {secret} and, all optional, label, username, location (website or app), slug (short name), description. It is sealed on this server; returns its ref (secret://…) to use in its place. The company’s owner and admins can use it too. Only the person themself: an agent never asks for the value.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_settings_secret_add'),
      inputSchema: addInput,
      outputSchema: z.object({ ref: z.string() }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.secret_add')
        const { secret, ...details } = addInput.parse(input)
        return { ref: await slugChecked(port.add({ userId: ctx.principal.id, value: secret, details: kept(details) })) }
      },
    },
    {
      name: 'settings.secret_reveal',
      module: MODULE_ID,
      summary:
        'Show the value of a kept password or key: {ref}. For a person to read or copy: your own; owner and admins: any. Not one that is only shared with you. Only the person themself: an agent never reads it, it passes the ref.',
      auditClass: 'read',
      activity: () => fact('activity_settings_secret_reveal'),
      inputSchema: revealInput,
      outputSchema: z.object({ secret: z.string() }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.secret_reveal')
        const { ref: reference } = revealInput.parse(input)
        const secret = await port.reveal(ctx.principal.id, idOf(reference))
        if (secret === null) throw notYours(reference)
        return { secret }
      },
    },
    {
      name: 'settings.secret_update',
      module: MODULE_ID,
      summary:
        'Change what is written about a kept password or key: {ref} and any of label, username, location, slug, description (null empties one; what is left out stays). The value and the ref stay as they are. Your own; owner and admins: any.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_settings_secret_update'),
      inputSchema: updateInput,
      outputSchema: z.object({ updated: z.literal(true) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requireMember(ctx, 'settings.secret_update')
        const { ref: reference, ...details } = updateInput.parse(input)
        const change = kept(details)
        if (Object.keys(change).length === 0) throw new KernelError('invalid_input', 'settings.secret_update: name at least one field to change')
        if (!(await slugChecked(port.update(ctx.principal.id, idOf(reference), change)))) throw notYours(reference)
        return { updated: true as const }
      },
    },
    {
      name: 'settings.secret_share',
      module: MODULE_ID,
      summary:
        'Share a kept password or key with people or AI co-workers, or stop: {ref, share_with?, stop_sharing_with?} (ids from settings.secrets_people). They can use it, never see its value, change it or share it on. Your own; owner and admins: any. Only the person themself, never an agent.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_settings_secret_share'),
      inputSchema: shareInput,
      outputSchema: z.object({ updated: z.literal(true) }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.secret_share')
        const { ref: reference, share_with: add = [], stop_sharing_with: remove = [] } = shareInput.parse(input)
        if (add.length + remove.length === 0) throw new KernelError('invalid_input', 'settings.secret_share: name someone in share_with or stop_sharing_with')
        if (add.length > 0) {
          const people = await port.people(ctx.principal.id)
          const unknown = add.find((id) => !people.some((p) => p.id === id && !p.admin))
          if (unknown) throw new KernelError('invalid_input', `${unknown} is nobody it can be shared with (settings.secrets_people lists them)`)
        }
        if (!(await port.share(ctx.principal.id, idOf(reference), { add, remove }))) throw notYours(reference)
        return { updated: true as const }
      },
    },
    {
      name: 'settings.secret_delete',
      module: MODULE_ID,
      summary:
        'Delete a kept password or key: {ref}. Its reference stops working everywhere it is written, for everyone it was shared with too; where a tool already used the value, nothing changes. Your own; owner and admins: any. Only the person themself, never an agent. deleted: false when there is none you may delete.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: () => fact('activity_settings_secret_delete'),
      inputSchema: deleteInput,
      outputSchema: z.object({ deleted: z.boolean() }),
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        requirePerson(ctx, 'settings.secret_delete')
        return { deleted: await port.remove(ctx.principal.id, idOf(deleteInput.parse(input).ref)) }
      },
    },
  ]
}
