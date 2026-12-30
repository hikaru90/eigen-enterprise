import type { Invite, Member, MemberStore } from './service'
import { and, asc, eq, gt, isNull, ne } from 'drizzle-orm'
import { authDb } from '$lib/server/db/auth-db'
import { memberInvite, user } from '$lib/server/db/auth.schema'
import { coworkerProfile } from '$lib/server/db/coworkers.schema'
import { formerMember } from '$lib/server/db/team.schema'
import { companySkillsToOwner } from '$lib/server/skills/store'
import { scrubRemovedMember } from './scrub'

/** Members live in the Better Auth user table (role column); invites in member_invite. */

const memberColumns = {
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role,
  kind: user.kind,
  createdAt: user.createdAt,
  avatarSha256: user.avatarSha256,
}
// Harness accounts exist for automated verification only: never listed as company members.
// A removed AI co-worker keeps its user row (what it wrote stays attributed) but is no member.
const production = and(eq(user.accountKind, 'production'), isNull(coworkerProfile.removedAt))

const members = () => authDb.select(memberColumns).from(user).leftJoin(coworkerProfile, eq(coworkerProfile.userId, user.id))

export const dbMemberStore: MemberStore = {
  async listMembers(): Promise<Member[]> {
    return members().where(production).orderBy(asc(user.createdAt))
  },
  async getMember(id) {
    const [row] = await members().where(and(eq(user.id, id), production)).limit(1)
    return row ?? null
  },
  async findMemberByEmail(email) {
    const [row] = await authDb.select(memberColumns).from(user).where(eq(user.email, email)).limit(1)
    return row ?? null
  },
  async setRole(id, role) {
    // ne(owner) and kind human again at write time: neither the owner row nor a co-worker is rewritten by this path.
    const rows = await authDb
      .update(user)
      .set({ role })
      .where(and(eq(user.id, id), ne(user.role, 'owner'), eq(user.kind, 'human')))
      .returning({ id: user.id })
    if (rows.length !== 1) throw new Error(`role change for ${id} matched ${rows.length} rows`)
  },
  async removeMember(id) {
    // First every official module deletes what it keeps of this member in its own schema
    // (contracts/sdk/official/lifecycle.ts; replaces the FK cascade from "user"). A failing module
    // blocks the removal, loudly: the member stays until no module data of theirs is left behind.
    await (await import('$lib/module-host/member-lifecycle')).runMemberRemoved(id)
    // The account goes (access ends); former_member keeps only that someone was removed, no name or
    // email (wish f3bd0f54, GDPR), then every stored trace of who they were is anonymized.
    const gone = await authDb.transaction(async (tx) => {
      await companySkillsToOwner(tx, id)
      const rows = await tx
        .delete(user)
        .where(and(eq(user.id, id), ne(user.role, 'owner'), eq(user.kind, 'human')))
        .returning({ id: user.id, name: user.name, email: user.email, avatarSha256: user.avatarSha256 })
      if (rows.length !== 1) throw new Error(`removing ${id} matched ${rows.length} rows`)
      const [row] = rows
      await tx
        .insert(formerMember)
        .values({ userId: row.id, name: '', email: '' })
        .onConflictDoUpdate({ target: formerMember.userId, set: { name: '', email: '', removedAt: new Date() } })
      return row
    })
    await scrubRemovedMember(gone)
  },
  async listOpenInvites(now) {
    return authDb
      .select()
      .from(memberInvite)
      .where(and(isNull(memberInvite.acceptedAt), gt(memberInvite.expiresAt, now)))
      .orderBy(asc(memberInvite.createdAt)) as Promise<Invite[]>
  },
  async insertInvite(invite) {
    await authDb.transaction(async (tx) => {
      await tx.delete(memberInvite).where(and(eq(memberInvite.email, invite.email), isNull(memberInvite.acceptedAt)))
      await tx.insert(memberInvite).values(invite)
    })
  },
  async findInviteByHash(tokenHash) {
    const [row] = await authDb.select().from(memberInvite).where(eq(memberInvite.tokenHash, tokenHash)).limit(1)
    return (row as Invite | undefined) ?? null
  },
  async getInvite(id) {
    const [row] = await authDb.select().from(memberInvite).where(eq(memberInvite.id, id)).limit(1)
    return (row as Invite | undefined) ?? null
  },
  async consumeInvite(id, now) {
    const rows = await authDb
      .update(memberInvite)
      .set({ acceptedAt: now })
      .where(and(eq(memberInvite.id, id), isNull(memberInvite.acceptedAt), gt(memberInvite.expiresAt, now)))
      .returning({ id: memberInvite.id })
    return rows.length === 1
  },
}
