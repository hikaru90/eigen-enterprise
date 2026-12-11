/**
 * Route files of an official module (scripts/module-build/README.md: `routes/<url path>/+server.ts`
 * under an `api` mount of release.json): the event the core's endpoint host hands an endpoint and
 * the handler type. Structurally a subset of SvelteKit's RequestEvent (the host passes the whole
 * event); a module on the SDK types its endpoints with these instead of the core's module-kit.
 */
export type ModuleRequestEvent<P extends Record<string, string> = Record<string, string>> = {
  request: Request
  url: URL
  params: P
}

export type RequestHandler<P extends Record<string, string> = Record<string, string>> = (
  event: ModuleRequestEvent<P>,
) => Response | Promise<Response>
