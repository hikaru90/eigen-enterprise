/**
 * Where an install's one-click Google / Microsoft sign-in relay lives
 * (plan/phase-connect-relay.md, decision C5): the installer writes it as the os
 * workload's CONNECT_RELAY_URL. Official installs use the dedicated neutral relay
 * at https://connect.eigenenterprise.app (never a company instance);
 * `--connect-relay off` (local test boxes) or a self-hosted relay replace it,
 * and the choice is kept across upgrades. The app itself has no default:
 * without the env it reports that no sign-in relay is configured.
 */

export const OFFICIAL_CONNECT_RELAY = 'https://connect.eigenenterprise.app'

export type ConnectRelay = string | 'off'

export function parseConnectRelayFlag(flag: string): ConnectRelay {
  if (flag === 'off') return 'off'
  let url: URL
  try {
    url = new URL(flag)
  } catch {
    throw new Error(`--connect-relay "${flag}" must be https://<host> of a sign-in relay, or off`)
  }
  if (url.protocol !== 'https:') throw new Error(`--connect-relay "${flag}" must use https`)
  if (url.origin !== flag) throw new Error(`--connect-relay "${flag}" must be an origin only (e.g. ${OFFICIAL_CONNECT_RELAY})`)
  return flag
}

/** An explicit flag wins (and is saved); a plain re-run (upgrade) keeps what the company has. */
export function resolveConnectRelay(flag: ConnectRelay | undefined, stored: ConnectRelay): ConnectRelay {
  return flag ?? stored
}

/** The os workload's env with CONNECT_RELAY_URL set to the relay, or removed when off. */
export function connectRelayEnv(env: Record<string, string>, relay: ConnectRelay): Record<string, string> {
  const { CONNECT_RELAY_URL: _previous, ...rest } = env
  return relay === 'off' ? rest : { ...rest, CONNECT_RELAY_URL: relay }
}
