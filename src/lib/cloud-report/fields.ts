import { m } from '$lib/paraglide/messages.js'

/**
 * Settings → What eigenEnterprise Cloud sees: the last report (kernel.cloud_report, exactly as it left the server)
 * in plain words, one row per top-level field, with its actual values. Every field the report has gets a row: a
 * field this page has no words for yet (a newer server) is shown under its own name with its raw value, never
 * left out. The raw report is shown as well.
 */

export type ReportRow = { key: string; label: string; lines: string[] }

export type Formats = {
  /** A moment (ISO) in the reader's words. */
  when: (iso: string) => string
  /** A whole number. */
  number: (n: number) => string
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const raw = (v: unknown) => JSON.stringify(v)

/** Bytes as people read them (decimal units, as disks are sold). */
export function bytes(n: number, number: (n: number) => string = (x) => x.toLocaleString()): string {
  const units = ['bytes', 'kB', 'MB', 'GB', 'TB'] as const
  let i = 0
  let v = n
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000
    i++
  }
  return i === 0 ? `${number(n)} ${units[0]}` : `${(Math.round(v * 10) / 10).toLocaleString()} ${units[i]}`
}

const days = (list: unknown, f: Formats): string => {
  if (!Array.isArray(list) || list.length === 0) return m.cloud_report_none()
  return list.map((d) => (isObj(d) ? `${String(d.day)}: ${f.number(Number(d.count))}` : raw(d))).join(', ')
}

function activityLines(a: unknown, f: Formats): string[] {
  if (a === null) return [m.cloud_report_cannot_say()]
  if (!isObj(a)) return [raw(a)]
  const storage = isObj(a.storage) ? a.storage : {}
  const size = (v: unknown) => (typeof v === 'number' ? bytes(v, f.number) : m.cloud_report_cannot_say())
  return [
    m.cloud_report_active_people({ day: f.number(Number(a.activePeople1d)), week: f.number(Number(a.activePeople7d)), month: f.number(Number(a.activePeople30d)) }),
    typeof a.lastSignInAt === 'string' ? m.cloud_report_last_sign_in({ when: f.when(a.lastSignInAt) }) : m.cloud_report_no_sign_in(),
    m.cloud_report_sign_ins_by_day({ days: days(a.signInsByDay, f) }),
    m.cloud_report_active_by_day({ days: days(a.activeByDay, f) }),
    m.cloud_report_errors_by_day({ days: days(a.errorsByDay, f) }),
    m.cloud_report_restarts_by_day({ days: days(a.restartsByDay, f) }),
    m.cloud_report_storage({ database: size(storage.databaseBytes), files: size(storage.filesBytes) }),
  ]
}

function aiUsageLines(rows: unknown, f: Formats): string[] {
  if (rows === null) return [m.cloud_report_cannot_say()]
  if (!Array.isArray(rows)) return [raw(rows)]
  const sum = (k: string) => rows.reduce((t: number, r) => t + (isObj(r) && typeof r[k] === 'number' ? (r[k] as number) : 0), 0)
  return [
    m.cloud_report_ai_usage_value({
      rows: f.number(rows.length),
      calls: f.number(sum('calls')),
      tokens: f.number(sum('promptTokens') + sum('completionTokens')),
      cost: (Math.round(sum('costUsd') * 100) / 100).toFixed(2),
    }),
  ]
}

const HEALTH: Record<string, () => string> = {
  healthy: () => m.cloud_report_health_healthy(),
  unhealthy: () => m.cloud_report_health_unhealthy(),
  unknown: () => m.cloud_report_health_unknown(),
}

/** The words for each field this page knows, in the report's order. */
const FIELDS: Record<string, { label: () => string; lines: (v: unknown, f: Formats) => string[] }> = {
  protocol: { label: () => m.cloud_report_field_protocol(), lines: (v) => [String(v)] },
  eeVersion: { label: () => m.cloud_report_field_ee_version(), lines: (v) => [String(v)] },
  features: { label: () => m.cloud_report_field_features(), lines: (v) => [Array.isArray(v) && v.length ? v.join(', ') : m.cloud_report_none()] },
  release: { label: () => m.cloud_report_field_release(), lines: (v) => [v === null ? m.cloud_report_none() : String(v)] },
  health: {
    label: () => m.cloud_report_field_health(),
    lines: (v) => {
      if (!isObj(v)) return [raw(v)]
      const state = HEALTH[String(v.os)]?.() ?? String(v.os)
      return typeof v.reconcileError === 'string' ? [state, m.cloud_report_health_problem({ problem: v.reconcileError })] : [state]
    },
  },
  seats: { label: () => m.cloud_report_field_seats(), lines: (v, f) => [typeof v === 'number' ? f.number(v) : m.cloud_report_cannot_say()] },
  hosts: { label: () => m.cloud_report_field_hosts(), lines: (v) => (Array.isArray(v) && v.length ? v.map(String) : [m.cloud_report_none()]) },
  disk: {
    label: () => m.cloud_report_field_disk(),
    lines: (v) => [isObj(v) ? m.cloud_report_disk_value({ used: String(v.usedGb), total: String(v.totalGb) }) : m.cloud_report_cannot_say()],
  },
  backup: {
    label: () => m.cloud_report_field_backup(),
    lines: (v, f) => {
      if (v === null) return [m.cloud_report_backup_off()]
      if (!isObj(v)) return [raw(v)]
      const ok = typeof v.lastOkAt === 'string' ? m.cloud_report_backup_last_ok({ when: f.when(v.lastOkAt) }) : m.cloud_report_backup_never()
      return typeof v.lastError === 'string' ? [ok, m.cloud_report_backup_problem({ problem: v.lastError })] : [ok]
    },
  },
  mail: {
    label: () => m.cloud_report_field_mail(),
    lines: (v) => {
      if (v === null) return [m.cloud_report_cannot_say()]
      const list = isObj(v) && Array.isArray(v.domains) ? v.domains : null
      if (!list) return [raw(v)]
      if (list.length === 0) return [m.cloud_report_none()]
      return list.map((d) => (isObj(d) ? (d.receive ? m.cloud_report_mail_receives({ domain: String(d.name) }) : String(d.name)) : raw(d)))
    },
  },
  aiUsage: { label: () => m.cloud_report_field_ai_usage(), lines: aiUsageLines },
  lastUpgrade: {
    label: () => m.cloud_report_field_last_upgrade(),
    lines: (v, f) => {
      if (v === null) return [m.cloud_report_none()]
      if (!isObj(v)) return [raw(v)]
      const p = { release: String(v.release), step: String(v.step), when: f.when(String(v.at)) }
      return [v.ok ? m.cloud_report_upgrade_ok(p) : v.rolledBack ? m.cloud_report_upgrade_rolled_back(p) : m.cloud_report_upgrade_failed(p)]
    },
  },
  activity: { label: () => m.cloud_report_field_activity(), lines: activityLines },
  ignoredFields: { label: () => m.cloud_report_field_ignored(), lines: (v) => [Array.isArray(v) && v.length ? v.join(', ') : m.cloud_report_none()] },
}

/** Every field of the report, in the order it was sent. */
export function reportRows(report: Record<string, unknown>, f: Formats): ReportRow[] {
  return Object.entries(report).map(([key, value]) => {
    const known = FIELDS[key]
    return known ? { key, label: known.label(), lines: known.lines(value, f) } : { key, label: key, lines: [raw(value)] }
  })
}
