import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { AVATAR_UPLOAD_MIMES, MAX_AVATAR_BASE64, normalizeProfileNames } from '$lib/profile/profile'
import type { BackupEmailDeps } from '$lib/server/auth/backup-email'
import type { AppearanceDeps } from '$lib/server/members/appearance'
import type { GroupDeps } from '$lib/server/members/groups'
import type { LanguageDeps } from '$lib/server/members/language'
import type { OpenJoinDeps } from '$lib/server/members/open-join'
import type { Actor, MemberDeps } from '$lib/server/members/service'
import type { CursorSharingStore } from '$lib/server/presence/cursor-sharing'
import { MEMBERS_MODULE_ID } from './manifest'

/**
 * members.* kernel tools: the agent manages members from chat, behind the
 * company's approval mode (invite and set_role are approval-gated). A person
 * acts with their stored role; the agent acts with admin rights, so it can
 * never touch the owner either.
 */

/** A person's own profile writes: the same services /api/onboarding/name, /api/profile and /api/profile/avatar call. */
export type ProfileDeps = {
  /** "What should I call you?" (setWelcomeDisplayName). */
  setCalled(userId: string, name: string): Promise<void>
  /** Already validated by normalizeProfileNames (saveProfileNames). */
  saveNames(
    userId: string,
    names: { firstName: string; lastName: string; name: string },
  ): Promise<void>
  /** Checks and converts the picture as the route does (prepareAvatar), then stores it; a refusal carries the route's sentence. */
  savePicture(
    userId: string,
    bytes: Uint8Array,
    mime: string,
  ): Promise<{ ok: true } | { ok: false; error: string }>
  profile(userId: string): Promise<unknown>
}

export type MembersToolDeps = {
  deps?: () => Promise<MemberDeps>
  actor?: (ctx: ToolContext) => Promise<Actor>
  groupDeps?: () => Promise<GroupDeps>
  profile?: () => Promise<ProfileDeps>
  openJoinDeps?: () => Promise<OpenJoinDeps>
  backupEmail?: () => Promise<BackupEmailDeps>
  appearance?: () => Promise<AppearanceDeps>
  cursorSharing?: () => Promise<CursorSharingStore>
  languageDeps?: () => Promise<LanguageDeps>
}

const backupSetInput = z.object({ email: z.string().min(1).max(320) }).strict()
const backupVerifyInput = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/, 'The code is 6 digits.'),
  })
  .strict()

async function liveBackupEmail(): Promise<BackupEmailDeps> {
  const { backupEmailDeps } = await import('$lib/server/auth/backup-email-live')
  return backupEmailDeps()
}

/** A refused backup-email step reads as the person's sentence (wrong code, too soon …). */
async function backupStep<T>(run: () => Promise<T>): Promise<T> {
  const { BackupEmailError } = await import('$lib/server/auth/backup-email')
  try {
    return await run()
  } catch (err) {
    if (err instanceof BackupEmailError)
      throw new KernelError('invalid_input', err.message, { reason: err.code })
    throw err
  }
}

const listInput = z.object({}).strict()
const appearanceInput = z.object({ theme: z.enum(['light', 'dark', 'system']) }).strict()

async function liveAppearance(): Promise<AppearanceDeps> {
  const { dbAppearance } = await import('$lib/server/members/appearance')
  return dbAppearance
}
const cursorSharingInput = z.object({ shared: z.boolean() }).strict()

async function liveCursorSharing(): Promise<CursorSharingStore> {
  const { cursorSharing } = await import('$lib/server/presence/cursor-sharing')
  return cursorSharing()
}
const inviteInput = z.object({ email: z.email(), role: z.enum(['admin', 'member']) }).strict()
const setRoleInput = z
  .object({ user_id: z.string().min(1), role: z.enum(['admin', 'member']) })
  .strict()
const groupCreateInput = z
  .object({
    name: z.string().min(1).max(80),
    description: z.string().max(500).optional(),
    member_ids: z.array(z.string().min(1)).optional(),
  })
  .strict()
const groupUpdateInput = z
  .object({
    group_id: z.string().min(1),
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(500).optional(),
    member_ids: z.array(z.string().min(1)).optional(),
  })
  .strict()
const groupDeleteInput = z.object({ group_id: z.string().min(1) }).strict()
const openJoinInput = z.object({ on: z.boolean() }).strict()
const localeSchema = z.enum(['en', 'de'])
const companyLanguageInput = z.object({ locale: localeSchema }).strict()
const myLanguageInput = z.object({ locale: localeSchema.nullable() }).strict()
const removeInput = z.object({ user_id: z.string().min(1) }).strict()
const calledInput = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name must not be empty.')
      .max(80, 'Name must be 80 characters or fewer.'),
  })
  .strict()
const namesInput = z.object({ first_name: z.string(), last_name: z.string() }).strict()
/** The route's limit (MAX_AVATAR_BYTES of picture bytes, as base64) and its types. */
const pictureInput = z
  .object({
    image_base64: z.string().min(1).max(MAX_AVATAR_BASE64),
    mime: z.enum(AVATAR_UPLOAD_MIMES),
  })
  .strict()

async function liveProfile(): Promise<ProfileDeps> {
  const [{ setWelcomeDisplayName }, profile, { prepareAvatar }] = await Promise.all([
    import('$lib/server/onboarding/welcome'),
    import('$lib/server/profile/service'),
    import('$lib/server/profile/avatar'),
  ])
  return {
    setCalled: setWelcomeDisplayName,
    saveNames: profile.saveProfileNames,
    savePicture: async (userId, bytes, mime) => {
      const prepared = await prepareAvatar(bytes, mime)
      if (!prepared.ok) return { ok: false, error: prepared.error }
      await profile.saveAvatar(userId, prepared.webp)
      return { ok: true }
    },
    profile: profile.getProfile,
  }
}

/** A person's own profile: the call must run as a person (themselves, or the brain acting as them). */
function selfOf(ctx: ToolContext): string {
  if (ctx.principal.kind !== 'human') {
    throw new KernelError(
      'no_person',
      'A profile belongs to a person; this call runs as no person.',
    )
  }
  return ctx.principal.id
}

async function liveGroupDeps(): Promise<GroupDeps> {
  const { groupDeps } = await import('$lib/server/members')
  return groupDeps()
}

async function liveOpenJoinDeps(): Promise<OpenJoinDeps> {
  const { openJoinDeps } = await import('$lib/server/members')
  return openJoinDeps()
}

async function liveLanguageDeps(): Promise<LanguageDeps> {
  const { dbLanguageStore } = await import('$lib/server/members/language-db')
  return { store: dbLanguageStore }
}

async function liveDeps(): Promise<MemberDeps> {
  const { memberDeps } = await import('$lib/server/members')
  return memberDeps()
}

async function liveActor(ctx: ToolContext): Promise<Actor> {
  // An AI co-worker is always a member (plan/phase-ai-coworkers.md §3), never the agent's admin rights.
  if (ctx.principal.kind === 'coworker') return { id: ctx.principal.id, role: 'member' }
  if (ctx.principal.kind !== 'human') return { id: ctx.principal.id, role: 'admin' }
  const { humanActor } = await import('$lib/server/members')
  return humanActor(ctx.principal.id)
}

export function createMembersTools(opts: MembersToolDeps = {}): ToolDescriptor[] {
  const deps = opts.deps ?? liveDeps
  const actor = opts.actor ?? liveActor
  const groupDeps = opts.groupDeps ?? liveGroupDeps
  const profile = opts.profile ?? liveProfile
  const openJoinDeps = opts.openJoinDeps ?? liveOpenJoinDeps
  const backupEmail = opts.backupEmail ?? liveBackupEmail
  const appearance = opts.appearance ?? liveAppearance
  const cursorSharing = opts.cursorSharing ?? liveCursorSharing
  const languageDeps = opts.languageDeps ?? liveLanguageDeps
  const language = () => import('$lib/server/members/language')
  const backup = () => import('$lib/server/auth/backup-email')
  const openJoin = () => import('$lib/server/members/open-join')
  const service = () => import('$lib/server/members/service')
  const groups = () => import('$lib/server/members/groups')
  return [
    {
      name: 'members.list',
      module: MEMBERS_MODULE_ID,
      summary: "List the company's members with their roles, and the invites not yet accepted.",
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) => (await service()).listMembers(await actor(ctx), await deps()),
    },
    {
      name: 'members.invite',
      module: MEMBERS_MODULE_ID,
      summary:
        'Invite a person by email as admin or member. Sends a one-time link through the company mail; accepting it creates their account with that role.',
      auditClass: 'external',
      approvalRisk: 'external',
      activity: (input: z.infer<typeof inviteInput>) =>
        input.role === 'admin'
          ? fact('activity_members_invite_admin', { email: input.email })
          : fact('activity_members_invite_member', { email: input.email }),
      inputSchema: inviteInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = inviteInput.parse(input)
        // The link is a credential: it goes to the invited address (company mail) or to
        // the person copying it in Settings → Members — never into the agent's transcript.
        const { url: _url, ...out } = await (
          await service()
        ).inviteMember(await actor(ctx), i, await deps())
        void _url
        return out.emailed
          ? out
          : {
              ...out,
              note: 'Company mail is not set up, so nothing was sent. The owner can copy a fresh invite link in Settings → Members.',
            }
      },
    },
    {
      name: 'members.set_role',
      module: MEMBERS_MODULE_ID,
      summary: "Change a member's role to admin or member. The owner's role can't be changed.",
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof setRoleInput>, output: unknown) => {
        const email = (output as { email?: string } | undefined)?.email
        return email === undefined
          ? fact('activity_members_set_role_unknown', { role: input.role })
          : fact('activity_members_set_role', { email, role: input.role })
      },
      inputSchema: setRoleInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = setRoleInput.parse(input)
        return (await service()).setMemberRole(
          await actor(ctx),
          { userId: i.user_id, role: i.role },
          await deps(),
        )
      },
    },
    {
      name: 'members.group_list',
      module: MEMBERS_MODULE_ID,
      summary:
        "List the company's groups (departments such as Sales or Dev) with their member ids.",
      auditClass: 'read',
      inputSchema: listInput,
      // Every member sees the company's groups (the service asks only membership).
      permission: { roles: ['admin', 'member', 'agent'] },
      handler: async (ctx) => (await groups()).listGroups(await actor(ctx), await groupDeps()),
    },
    {
      name: 'members.group_create',
      module: MEMBERS_MODULE_ID,
      summary:
        'Create a group (e.g. Sales) with an optional description and member ids (from members.list).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof groupCreateInput>) => fact('activity_members_group_create', { name: input.name }),
      inputSchema: groupCreateInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = groupCreateInput.parse(input)
        return (await groups()).createGroup(
          await actor(ctx),
          { name: i.name, description: i.description, memberIds: i.member_ids },
          await groupDeps(),
        )
      },
    },
    {
      name: 'members.group_update',
      module: MEMBERS_MODULE_ID,
      summary:
        'Rename a group, change its description, or replace its members (member_ids is the full new list).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (_input: z.infer<typeof groupUpdateInput>, output: unknown) => {
        const name = (output as { name?: string } | undefined)?.name
        return name ? fact('activity_members_group_update', { name }) : fact('activity_members_group_update_unnamed')
      },
      inputSchema: groupUpdateInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = groupUpdateInput.parse(input)
        return (await groups()).updateGroup(
          await actor(ctx),
          {
            groupId: i.group_id,
            name: i.name,
            description: i.description,
            memberIds: i.member_ids,
          },
          await groupDeps(),
        )
      },
    },
    {
      name: 'members.group_delete',
      module: MEMBERS_MODULE_ID,
      summary:
        'Delete a group. Everything shared with the group stops being shared with its members.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: (_input: z.infer<typeof groupDeleteInput>, output: unknown) => {
        const name = (output as { name?: string } | undefined)?.name
        return name ? fact('activity_members_group_delete', { name }) : fact('activity_members_group_delete_unnamed')
      },
      inputSchema: groupDeleteInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = groupDeleteInput.parse(input)
        return (await groups()).deleteGroup(
          await actor(ctx),
          { groupId: i.group_id },
          await groupDeps(),
        )
      },
    },
    {
      name: 'members.remove',
      module: MEMBERS_MODULE_ID,
      summary:
        'Remove a member from the company (Settings → Members): they lose their account’s access. The owner can’t be removed.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: (_input: z.infer<typeof removeInput>, output: unknown) => {
        const email = (output as { email?: string } | undefined)?.email
        return email === undefined ? fact('activity_members_remove_unknown') : fact('activity_members_remove', { email })
      },
      inputSchema: removeInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = removeInput.parse(input)
        return (await service()).removeMember(await actor(ctx), { userId: i.user_id }, await deps())
      },
    },
    {
      name: 'members.get_open_join',
      module: MEMBERS_MODULE_ID,
      summary:
        'Whether the company is open to join (Settings → Members): when on, anyone who verifies their email with a sign-in code on /signup joins as a member. Off by default.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) =>
        (await openJoin()).readOpenJoin(await actor(ctx), await openJoinDeps()),
    },
    {
      name: 'members.set_open_join',
      module: MEMBERS_MODULE_ID,
      summary:
        'Switch open join (Settings → Members): on = anyone who verifies their email on /signup joins the company as a member; off = people join by invite only.',
      auditClass: 'mutate',
      // Open join lets anyone on the internet into the company: public.
      approvalRisk: 'public',
      activity: (input: z.infer<typeof openJoinInput>) =>
        input.on
          ? fact('activity_members_set_open_join_on')
          : fact('activity_members_set_open_join_off'),
      inputSchema: openJoinInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = openJoinInput.parse(input)
        return (await openJoin()).setOpenJoin(await actor(ctx), { on: i.on }, await openJoinDeps())
      },
    },
    {
      name: 'members.get_company_language',
      module: MEMBERS_MODULE_ID,
      summary:
        'The company’s default language (Settings → Company): what members who never chose their own language see. locale null = never set (English).',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) =>
        (await language()).readCompanyLanguage(await actor(ctx), await languageDeps()),
    },
    {
      name: 'members.set_company_language',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set the company’s default language, en or de (Settings → Company). Members who chose their own language keep it; everyone else sees the company language.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof companyLanguageInput>) =>
        input.locale === 'de'
          ? fact('activity_members_set_company_language_de')
          : fact('activity_members_set_company_language_en'),
      inputSchema: companyLanguageInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx, input) => {
        const i = companyLanguageInput.parse(input)
        return (await language()).setCompanyLanguage(
          await actor(ctx),
          { locale: i.locale },
          await languageDeps(),
        )
      },
    },
    {
      name: 'members.get_my_language',
      module: MEMBERS_MODULE_ID,
      summary:
        'Your own language (Settings → Account): locale is your explicit choice (null = you follow the company language), companyDefault the company’s, effective what you see.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        const self = selfOf(ctx)
        return (await language()).readMyLanguage(
          { ...(await actor(ctx)), id: self },
          await languageDeps(),
        )
      },
    },
    {
      name: 'members.set_my_language',
      module: MEMBERS_MODULE_ID,
      summary:
        'Choose your own language, en or de (Settings → Account); it wins over the company language. null = follow the company language again.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof myLanguageInput>) =>
        input.locale
          ? input.locale === 'de'
            ? fact('activity_members_set_my_language_de')
            : fact('activity_members_set_my_language_en')
          : fact('activity_members_set_my_language_company'),
      inputSchema: myLanguageInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = myLanguageInput.parse(input)
        const self = selfOf(ctx)
        return (await language()).setMyLanguage(
          { ...(await actor(ctx)), id: self },
          { locale: i.locale },
          await languageDeps(),
        )
      },
    },
    {
      name: 'members.set_my_called',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set what the company calls you (the welcome’s “What should I call you?”): your display name, also your account name.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof calledInput>) => fact('activity_members_set_my_called', { name: input.name.trim() }),
      inputSchema: calledInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = calledInput.parse(input)
        const userId = selfOf(ctx)
        await (await profile()).setCalled(userId, i.name)
        return { ok: true, name: i.name }
      },
    },
    {
      name: 'members.set_my_name',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set your own first and last name (both required); your account name becomes “First Last”.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof namesInput>) =>
        input.last_name.trim() === ''
          ? fact('activity_members_set_my_name_first', { first: input.first_name.trim() })
          : fact('activity_members_set_my_name', { first: input.first_name.trimStart(), last: input.last_name.trimEnd() }),
      inputSchema: namesInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = namesInput.parse(input)
        const userId = selfOf(ctx)
        const names = normalizeProfileNames({ firstName: i.first_name, lastName: i.last_name })
        if (!names.ok) throw new KernelError('invalid_input', names.error)
        const p = await profile()
        await p.saveNames(userId, names)
        return { profile: await p.profile(userId) }
      },
    },
    {
      name: 'members.get_my_appearance',
      module: MEMBERS_MODULE_ID,
      summary:
        'Your own appearance (Settings → Account → Appearance): theme light, dark or system (follows the device). null = never chosen, each device keeps its own.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => ({ appearance: { theme: await (await appearance()).get(selfOf(ctx)) } }),
    },
    {
      name: 'members.set_my_appearance',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set your own appearance: theme light, dark or system (follows the device). Kept with your account, so it applies on every device the next time a page loads. The company style itself is the brand (admins).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof appearanceInput>) => fact('activity_members_set_my_appearance', { theme: input.theme }),
      inputSchema: appearanceInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = appearanceInput.parse(input)
        const userId = selfOf(ctx)
        await (await appearance()).set(userId, i.theme)
        return { appearance: { theme: i.theme } }
      },
    },
    {
      name: 'members.get_my_cursor_sharing',
      module: MEMBERS_MODULE_ID,
      summary:
        'Whether colleagues on the same page see your own mouse movements (your menu at the foot of the sidebar → Disable mouse movement sharing). shared: true = they do, the default.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => ({ cursor: { shared: await (await cursorSharing()).get(selfOf(ctx)) } }),
    },
    {
      name: 'members.set_my_cursor_sharing',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set whether colleagues on the same page see your own mouse movements: shared false disables it at once on every device. You still see theirs, and they still see which page you are on (messages.set_share_where).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: z.infer<typeof cursorSharingInput>) =>
        input.shared ? fact('activity_members_cursor_sharing_on') : fact('activity_members_cursor_sharing_off'),
      inputSchema: cursorSharingInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = cursorSharingInput.parse(input)
        const userId = selfOf(ctx)
        await (await cursorSharing()).set(userId, i.shared)
        return { cursor: { shared: i.shared } }
      },
    },
    {
      name: 'members.get_my_backup_email',
      module: MEMBERS_MODULE_ID,
      summary:
        'Your own backup email address (Settings → Account) and whether it is confirmed: if your main mailbox is out of reach, the sign-in page can send your code there. null = none set.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => ({
        backup: await (await backup()).getBackupEmail(await backupEmail(), selfOf(ctx)),
      }),
    },
    {
      name: 'members.set_my_backup_email',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set your own backup email address (a different one than you sign in with) and mail it a 6-digit code; confirm it with members.verify_my_backup_email. Until confirmed, no sign-in code goes there. A new code at most once a minute.',
      auditClass: 'external',
      approvalRisk: 'internal',
      activity: () => fact('activity_members_set_my_backup_email'),
      inputSchema: backupSetInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = backupSetInput.parse(input)
        const userId = selfOf(ctx)
        const d = await backupEmail()
        return {
          backup: await backupStep(async () => (await backup()).setBackupEmail(d, userId, i.email)),
        }
      },
    },
    {
      name: 'members.verify_my_backup_email',
      module: MEMBERS_MODULE_ID,
      summary:
        'Confirm your own backup email address with the 6-digit code mailed to it (10 minutes, 5 tries).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_members_verify_my_backup_email'),
      inputSchema: backupVerifyInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = backupVerifyInput.parse(input)
        const userId = selfOf(ctx)
        const d = await backupEmail()
        return {
          backup: await backupStep(async () =>
            (await backup()).verifyBackupEmail(d, userId, i.code),
          ),
        }
      },
    },
    {
      name: 'members.remove_my_backup_email',
      module: MEMBERS_MODULE_ID,
      summary:
        'Remove your own backup email address: sign-in codes then only go to the address you sign in with.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_members_remove_my_backup_email'),
      inputSchema: listInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx) => {
        const userId = selfOf(ctx)
        await (await backup()).removeBackupEmail(await backupEmail(), userId)
        return { backup: null }
      },
    },
    {
      name: 'members.set_my_picture',
      module: MEMBERS_MODULE_ID,
      summary:
        'Set your own profile picture: an already cropped square PNG, JPEG or WebP (64–512 px, at most 1 MB) as base64, stored as WebP — the same picture the profile page uploads after cropping.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_members_set_my_picture'),
      inputSchema: pictureInput,
      permission: { roles: ['admin', 'member'] },
      handler: async (ctx, input) => {
        const i = pictureInput.parse(input)
        const userId = selfOf(ctx)
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(i.image_base64))
          throw new KernelError('invalid_input', 'image_base64 is not base64.')
        const p = await profile()
        const saved = await p.savePicture(
          userId,
          new Uint8Array(Buffer.from(i.image_base64, 'base64')),
          i.mime,
        )
        if (!saved.ok) throw new KernelError('invalid_input', saved.error)
        return { profile: await p.profile(userId) }
      },
    },
  ]
}
