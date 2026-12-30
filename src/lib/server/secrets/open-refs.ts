import { KernelError } from '$lib/kernel/errors'
import type { SecretRefs } from '$lib/kernel/registry'
import { actsAsMember } from '$lib/kernel/principals'
import { hasVaultRef } from '$lib/secrets/refs'
import { isSensitiveField } from '../../../../contracts/sdk/official/redact-for-log'
import { liveVaultDeps, openRefs, type VaultDeps } from './vault'

/**
 * Where a kept secret (`secret://…`) turns back into its value: in the registry, for one tool call, on
 * this server. Only in a field that is a secret by its name (password, apiKey, clientSecret, token …):
 * the same rule that hides a field from logs and approval records (redact-for-log.ts), so a value that
 * is filled in is a value no record keeps. Everywhere else the reference stays the text it is, so
 * words an attacker gets into a mail or a page cannot make the agent write the value somewhere.
 */

/** Tools whose secret field has another name. */
const SECRET_FIELDS: Readonly<Record<string, readonly string[]>> = {
  // An environment variable of an app: the approval card and the log show the reference.
  'website.app_env_set': ['value'],
}

const isWhole = (text: string) => /^secret:\/\/\S+$/.test(text) && hasVaultRef(text)

function secretTexts(tool: string, value: unknown, field: string | null, out: string[]): void {
  if (typeof value === 'string') {
    if (field !== null && isWhole(value) && opens(tool, field)) out.push(value)
  } else if (Array.isArray(value)) {
    for (const v of value) secretTexts(tool, v, field, out)
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) secretTexts(tool, v, k, out)
  }
}

const opens = (tool: string, field: string) => isSensitiveField(field) || (SECRET_FIELDS[tool]?.includes(field) ?? false)

function filled(tool: string, value: unknown, field: string | null, values: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return field !== null && opens(tool, field) ? (values.get(value) ?? value) : value
  if (Array.isArray(value)) return value.map((v) => filled(tool, v, field, values))
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filled(tool, v, k, values)]))
  }
  return value
}

/** Text (and text inside a result) with every filled-in value written as its reference again. */
function concealer(values: ReadonlyMap<string, string>) {
  const pairs = [...values].sort((a, b) => b[1].length - a[1].length)
  const text = (s: string) => pairs.reduce((t, [ref, value]) => t.replaceAll(value, ref), s)
  const deep = (v: unknown): unknown => {
    if (typeof v === 'string') return text(v)
    if (Array.isArray(v)) return v.map(deep)
    if (v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]))
    }
    return v
  }
  return { text, deep }
}

export function createSecretRefs(deps: VaultDeps): SecretRefs {
  return async (tool, input, principal) => {
    const wanted: string[] = []
    secretTexts(tool, input, null, wanted)
    if (wanted.length === 0) return null
    if (!actsAsMember(principal)) {
      throw new KernelError('permission_denied', `${tool}: a kept secret (secret://…) belongs to people; ${principal.kind} principals have none`)
    }
    const values = await openRefs(principal.id, wanted, deps)
    const missing = wanted.find((ref) => !values.has(ref))
    if (missing) {
      throw new KernelError(
        'invalid_input',
        `${tool}: ${missing} is not one this person can use (deleted, or not shared with them). Ask them to write it again or to save it in Settings → Passwords and keys.`,
      )
    }
    const { text, deep } = concealer(values)
    return { input: filled(tool, input, null, values), concealText: text, conceal: deep }
  }
}

export const liveSecretRefs: SecretRefs = createSecretRefs(liveVaultDeps)
