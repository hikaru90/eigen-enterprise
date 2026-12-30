import type { EvalCompany } from '../harness'
import type { CompanyFixture } from '../types'
import type { ErrandCtx } from './errands/types'
import type { ToolResults } from './script'
import { COMPANY } from '../fixture/company'
import { localDateOf } from '../fixture/time'
import { idIn, runAsPerson } from '../locked-modules'

/** The account the graders' and the played person's calls are billed to. */
export const JUDGE_USER_ID = 'eb-judge'

export type ExtraWorld = Partial<Pick<CompanyFixture, 'mail' | 'drive' | 'contacts' | 'events'>>

export const withExtra = (extra: ExtraWorld = {}): CompanyFixture => ({
  ...COMPANY,
  mail: [...COMPANY.mail, ...(extra.mail ?? [])],
  drive: [...COMPANY.drive, ...(extra.drive ?? [])],
  contacts: [...COMPANY.contacts, ...(extra.contacts ?? [])],
  events: [...COMPANY.events, ...(extra.events ?? [])],
})

export function errandCtx(company: EvalCompany): ErrandCtx {
  const { ids, seat, member } = company.seeded
  return {
    seeded: company.seeded,
    id(key) {
      const id = ids.get(key)
      if (!id) throw new Error(`eval:bench: ${key} was not seeded`)
      return id
    },
    seat: (key) => seat[key],
    day: (offset) => localDateOf(company.anchor, COMPANY.company.timeZone, offset),
    as: (who, tool, input) => runAsPerson(company.boot.kernel.registry, member[who], tool, input, { approvedBy: member.martin }),
    put: (key, id) => void ids.set(key, id),
  }
}

/**
 * What a working company has beyond the seeded one: mail that can be sent (captured, never delivered),
 * the CRM switched on, invoice settings. The app's own notices about tasks are switched off: they are mail
 * the assistant did not write. The approvals given while seeding are cleared afterwards: an
 * approval counts for later calls of the same tool, so leftovers would let the assistant act unasked.
 */
export async function openForBusiness(company: EvalCompany, prepare?: (c: ErrandCtx) => Promise<void>): Promise<ErrandCtx> {
  const c = errandCtx(company)
  const { appSql } = await import('$lib/server/db')
  const { companyMail } = await import('$lib/server/mail')
  await appSql`insert into mail_fake_identities (identity, verified) values (${COMPANY.company.domain}, true), (${`hello@${COMPANY.company.domain}`}, true) on conflict (identity) do update set verified = true`
  await companyMail().saveVerified({ region: 'eu-central-1', accessKeyId: 'AKIAEVALBENCHONLY000', secretAccessKey: 'eval-bench-only-not-a-real-secret-000000', emailFrom: `hello@${COMPANY.company.domain}`, testRecipient: `martin@${COMPANY.company.domain}`, updatedBy: company.seeded.member.martin })
  await c.as('martin', 'kernel.module_activate', { module_id: 'crm' })
  await c.as('martin', 'invoices.settings_set', {
    seller: { name: 'Fjordlight Studio GmbH', street: 'Hafenweg 3', postcode: '20457', city: 'Hamburg', country: 'DE', vatId: 'DE123456789', email: `sales@${COMPANY.company.domain}`, contactName: 'Ony Okafor', phone: '+49 40 5550100', iban: 'DE02120300000000202051' },
    smallBusiness: false,
    numberPrefix: 'FJ-',
    paymentDays: 14,
  })
  for (const id of Object.values(company.seeded.member)) {
    await appSql`insert into user_preference (user_id, task_emails_enabled) values (${id}, false) on conflict (user_id) do update set task_emails_enabled = false`
  }
  await prepare?.(c)
  await appSql`delete from kernel_approvals`
  await appSql`delete from mail_fake_sent`
  return c
}

/** The harness account of the judge; not a member of the company. */
export async function addJudge(): Promise<void> {
  const { authDb } = await import('$lib/server/db/auth-db')
  const { user } = await import('$lib/server/db/auth.schema')
  await authDb.insert(user).values({ id: JUDGE_USER_ID, name: 'Eval judge', email: 'judge@eval.invalid', emailVerified: true, role: 'member', accountKind: 'harness' })
}

/** Keeps each tool's latest result (the scripted model reads ids from it); behaviour is unchanged. */
export function keepToolResults(company: EvalCompany): ToolResults {
  const results: ToolResults = new Map()
  const registry = company.boot.kernel.registry
  const original = registry.execute.bind(registry)
  registry.execute = (async (...args: Parameters<typeof original>) => {
    const out = await original(...args)
    results.set(args[0], out)
    return out
  }) as typeof registry.execute
  return results
}

/** A new direct conversation of a person with another seat. */
export async function openDm(c: ErrandCtx, from: 'martin' | 'ony', withUserId: string): Promise<string> {
  return idIn(await c.as(from, 'messages.open_dm', { user_ids: [withUserId] }), 'conversation', 'messages.open_dm')
}
