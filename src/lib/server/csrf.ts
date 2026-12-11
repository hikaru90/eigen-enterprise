/**
 * Cross-site form-submission protection — SvelteKit's own `csrf.checkOrigin` rule, run as the first
 * `handle` so that exactly the endpoints which other servers call by design can be exempted
 * (svelte.config.js turns the built-in check off; this is the only replacement, no route is
 * unprotected by accident). The rule and the exempt paths (each authenticated on its own: SNS-signed
 * SES events and inbound mail, RFC 8058 one-click unsubscribe, the LiveKit webhook's JWT) live in the
 * official-module SDK, so a module's endpoint specs check the same rule.
 */
export { CSRF_EXEMPT_PATHS, csrfRefusal, isCsrfExempt, isForbiddenCrossSiteForm } from '../../../contracts/sdk/official/routes'
