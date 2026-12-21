import { sql } from 'drizzle-orm'
import { building } from '$app/environment'
import type { LedgerPort } from '$lib/kernel/ledger-tools'
import { m } from '$lib/paraglide/messages.js'
import { SECURITY_HREF } from '$lib/security/types'
import { getUserRole } from '$lib/server/auth/user-role'
import { companyDb } from '$lib/server/db'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { readDomainsConfig } from '$lib/server/domains/config'
import { appendLedgerEvent } from './append'
import { GENESIS } from './hash'
import { LEDGER_NAMES, type LedgerName } from './types'
import { verifyLedger } from './verify'
import {
  BOOKKEEPING_KINDS,
  ledgerFindings,
  readWitness,
  verifyAllLedgers,
  verifyDue,
  VERIFIED_KIND,
  witnessDue,
  WITNESSED_KIND,
  witnessLedgers,
  witnessState,
  type LedgerAlarm,
  type LedgerHeadRow,
  type StoredEvent,
  type WitnessRunDeps,
} from './witness-run'

type HeadRow = { ledger: string; seq: string | number; hash: string; updated_at: Date | string }

async function headRows(): Promise<HeadRow[]> {
  return rowsFromDbExecute<HeadRow>(await companyDb().execute(sql`SELECT ledger, seq, hash, updated_at FROM ledger_heads`))
}

async function headsWithEvents(): Promise<LedgerHeadRow[]> {
  return (await headRows())
    .filter((r) => (LEDGER_NAMES as readonly string[]).includes(r.ledger) && Number(r.seq) > 0)
    .map((r) => ({ ledger: r.ledger as LedgerName, seq: Number(r.seq), hash: r.hash }))
}

async function lastOf(ledger: LedgerName, kinds: readonly string[], not = false): Promise<StoredEvent | null> {
  const list = sql.join(
    kinds.map((k) => sql`${k}`),
    sql`, `,
  )
  const [row] = rowsFromDbExecute<{ seq: string | number; at: Date | string; payload: unknown }>(
    await companyDb().execute(
      not
        ? sql`SELECT seq, at, payload FROM ledger_events WHERE ledger = ${ledger} AND kind NOT IN (${list}) ORDER BY seq DESC LIMIT 1`
        : sql`SELECT seq, at, payload FROM ledger_events WHERE ledger = ${ledger} AND kind IN (${list}) ORDER BY seq DESC LIMIT 1`,
    ),
  )
  return row ? { seq: Number(row.seq), at: new Date(row.at).toISOString(), payload: row.payload } : null
}

async function hashAt(ledger: LedgerName, seq: number): Promise<string | null> {
  const [row] = rowsFromDbExecute<{ hash: string }>(await companyDb().execute(sql`SELECT hash FROM ledger_events WHERE ledger = ${ledger} AND seq = ${seq}`))
  return row?.hash ?? null
}

/**
 * The alarm (never silent): the server log, then the security checks run now so Settings → Security
 * and the bell show `ledger_intact` and the owner and admins get its push. Should that run not
 * announce it (another run is going on, it was announced before, Cloud could not be read), the
 * owner and admins are pushed here directly.
 */
async function raiseAlarm(a: LedgerAlarm): Promise<void> {
  console.error('[ledger] ALARM: the business ledger’s history no longer matches', a)
  const { liveSecurityDeps } = await import('$lib/server/security/live')
  const { runSecurityChecks } = await import('$lib/server/security/service')
  const deps = liveSecurityDeps()
  let announced = false
  try {
    announced = (await runSecurityChecks(deps, 'manual'))?.announced.includes('ledger_intact') ?? false
  } catch (err) {
    console.error('[ledger] the security checks after the alarm failed', { message: err instanceof Error ? err.message : String(err) })
  }
  if (announced) return
  const errors: string[] = []
  for (const admin of await deps.admins()) {
    const o = { locale: admin.locale }
    try {
      await deps.push(admin.id, {
        title: m.ledger_alarm_title({}, o),
        body: m.ledger_alarm_body({ ledger: a.ledger, seq: a.seq }, o),
        url: SECURITY_HREF,
        tag: 'ledger-alarm',
      })
    } catch (err) {
      errors.push(`${admin.id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (errors.length) console.error('[ledger] some alarm pushes failed', { errors })
}

export function liveWitnessDeps(): WitnessRunDeps {
  return {
    config: readDomainsConfig(process.env),
    fetch,
    heads: headsWithEvents,
    lastOf,
    append: async (input) => {
      await appendLedgerEvent(companyDb(), input)
    },
    verify: (ledger) => verifyLedger(companyDb(), ledger),
    alarm: raiseAlarm,
  }
}

/** The security check `ledger_intact`'s source. */
export async function liveLedgerFindings() {
  return ledgerFindings({ ...liveWitnessDeps(), hashAt })
}

/** The ledger audit reads over the company database (kernel tables, no RLS). */
export const liveLedgerPort: LedgerPort = {
  canAudit: async (userId) => {
    const role = await getUserRole(userId)
    return role === 'owner' || role === 'admin'
  },
  status: async () => {
    const byName = new Map((await headRows()).map((r) => [r.ledger, r]))
    const ledgers = await Promise.all(
      LEDGER_NAMES.map(async (ledger) => {
        const r = byName.get(ledger)
        const [witnessed, real, verified] = await Promise.all([lastOf(ledger, [WITNESSED_KIND]), lastOf(ledger, BOOKKEEPING_KINDS, true), lastOf(ledger, [VERIFIED_KIND])])
        const lastWitness = readWitness(witnessed)
        const verifiedOk = verified ? (verified.payload as { ok?: unknown }).ok === true : false
        return {
          ledger,
          seq: r ? Number(r.seq) : 0,
          hash: r ? r.hash : GENESIS,
          updatedAt: r ? new Date(r.updated_at).toISOString() : null,
          lastWitness,
          witnessState: witnessState(lastWitness?.seq ?? null, real?.seq ?? null),
          lastVerify: verified ? { at: verified.at, ok: verifiedOk } : null,
        }
      }),
    )
    return { witnessing: readDomainsConfig(process.env) ? ('cloud' as const) : ('none' as const), ledgers }
  },
  verify: async (ledger) => ({ ledger, ...(await verifyLedger(companyDb(), ledger)) }),
  witnessNow: () => witnessLedgers(liveWitnessDeps()),
}

/** The night's slots are checked every ten minutes; once a day / once a week is decided below. */
export const LEDGER_TICK_MS = 10 * 60_000

let started = false

/**
 * Witness nightly (a random minute between 02:00 and 04:00 server time, once a day) and verify
 * weekly (Sunday from 03:00, unless a `verified` event is younger than six days). A ledger
 * without events is left alone by both.
 */
export function startLedgerTicker(): void {
  if (started || building) return
  started = true
  const slotMinute = Math.floor(Math.random() * 120)
  let witnessedDay: string | null = null
  // A broken chain gets no `verified` event: this keeps its alarm to once per Sunday.
  let verifiedDay: string | null = null
  const run = async () => {
    const now = new Date()
    const deps = liveWitnessDeps()
    if (witnessDue(now, slotMinute, witnessedDay)) {
      witnessedDay = now.toDateString()
      try {
        const r = await witnessLedgers(deps)
        if (r.status === 'unwitnessed') console.warn('[ledger] not witnessed: this server has no Cloud connection (no RFC 3161 timestamping yet)')
        else if (r.witnessed.length) console.info('[ledger] witnessed', { witnessed: r.witnessed })
      } catch (err) {
        console.error('[ledger] witnessing failed', { message: err instanceof Error ? err.message : String(err) })
      }
    }
    try {
      const heads = await deps.heads()
      if (heads.length === 0) return
      const verified = await Promise.all(heads.map((h) => lastOf(h.ledger, [VERIFIED_KIND])))
      const newest = verified.map((v) => v?.at ?? null).sort().at(0) ?? null
      if (verifiedDay === now.toDateString() || !verifyDue(now, verified.some((v) => v === null) ? null : newest)) return
      verifiedDay = now.toDateString()
      const results = await verifyAllLedgers(deps)
      console.info('[ledger] weekly verify', { results: results.map((r) => ({ ledger: r.ledger, ok: r.ok })) })
    } catch (err) {
      console.error('[ledger] weekly verify failed', { message: err instanceof Error ? err.message : String(err) })
    }
  }
  void run()
  const timer = setInterval(() => void run(), LEDGER_TICK_MS)
  if (typeof timer.unref === 'function') timer.unref()
}
