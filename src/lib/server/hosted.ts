import { env } from '$env/dynamic/private'

/**
 * Whether this instance is hosted: managed by eigenEnterprise Cloud (the fleet agent's local token
 * EE_FLEET_LOCAL_TOKEN is set). The one server-side check; the client reads it as `shell.hosted`
 * from the (nucleus) layout, never by looking at env itself. On hosted, Cloud runs the sign-in relay
 * and Settings → Sign-in apps is not there.
 */
export function isHosted(): boolean {
  return Boolean(env.EE_FLEET_LOCAL_TOKEN)
}
