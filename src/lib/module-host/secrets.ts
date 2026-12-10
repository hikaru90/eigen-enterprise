import { createHash } from 'node:crypto'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'

/**
 * Sealed secrets for official modules (`ctx.secrets`): a module keeps a secret it was given (an API
 * key) in its own table, sealed, never in plaintext. Sealed the way the host OAuth service seals
 * grant tokens (src/lib/server/oauth/seal.ts): AES-256-GCM (`envelope.ts`) with a key derived for this
 * purpose only from the instance TENANT_MASTER_KEY, so background work can open it without a
 * person's session. The AAD binds a sealed value to its module and secret name: one module cannot
 * open another's secret, nor a secret moved to another name.
 *
 * The host stores nothing: the module stores the sealed string (its own table) and asks the host
 * to open it where it needs the plain value. Never log the plain value.
 */

const PURPOSE = 'module-secret'

export type ModuleSecretSeal = {
  seal(name: string, value: string): string
  open(name: string, sealed: string): string
}

export type ModuleSecrets = {
  /** The seal of one module's secrets (TENANT_MASTER_KEY read at call time; fails loud without it). */
  sealer(moduleId: string): Promise<ModuleSecretSeal>
}

export function moduleSecretSeal(masterKey: string | undefined, moduleId: string): ModuleSecretSeal {
  const k = masterKey?.trim()
  if (!k) throw new Error('TENANT_MASTER_KEY is required to store a module secret')
  if (!moduleId.trim()) throw new Error('A module secret needs the module id')
  const key = createHash('sha256').update(`${PURPOSE}:${k}`, 'utf8').digest()
  const aad = (name: string) => {
    if (!name.trim()) throw new Error(`A secret of module ${moduleId} needs a name`)
    return `module_secret:${moduleId}:${name}`
  }
  return {
    seal: (name, value) => encryptEnvelope(value, key, aad(name)),
    open: (name, sealed) => decryptEnvelope(sealed, key, aad(name)),
  }
}

/** The live `ctx.secrets`: the instance master key from the server env, read when a sealer is asked for. */
export const hostModuleSecrets: ModuleSecrets = {
  async sealer(moduleId) {
    const { env } = await import('$lib/server/env/private-env')
    return moduleSecretSeal(env.TENANT_MASTER_KEY, moduleId)
  },
}
