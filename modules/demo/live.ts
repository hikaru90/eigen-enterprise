import type { DemoPorts } from './tools'
import { authOf, type OfficialModuleContext } from '../../contracts/sdk/official'

/**
 * The demo's server side, all through core auth (ctx.auth, contracts/sdk/official/auth.ts; the
 * host implements it in src/lib/module-host/official-sdk.ts):
 *  - a teammate joins the way a person does: the owner invites (members.invite's service), the
 *    invite is accepted and creates the account with the invited role. The teammates' addresses are
 *    fictitious (.example): no invite is mailed, and nobody is signed in;
 *  - login-free guest access is core auth (the /login entry): read, checked, stored and audited there.
 */
export function demoPorts(ctx: OfficialModuleContext): DemoPorts {
  const auth = authOf(ctx)
  return {
    roleOf: (userId) => auth.roleOf(userId),
    personOf: async (userId) => {
      const person = await auth.personOf(userId)
      if (!person) throw new Error(`user ${userId} is not a member`)
      return person
    },
    addTeammate: (owner, t) => auth.addMember(owner, { email: t.email, role: t.role, name: `${t.firstName} ${t.lastName}` }),
    guestAccess: auth.guestAccess,
  }
}
