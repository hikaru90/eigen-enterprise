/**
 * `$app/navigation` in a module's SERVER bundle: inert. A server render never navigates; the
 * lifecycle hooks register nothing and the calls resolve without doing anything (the browser's
 * island shims do the real work).
 */
const done = async (): Promise<void> => {}
const none = (): void => {}

export const goto = done
export const invalidate = done
export const invalidateAll = done
export const refreshAll = done
export const preloadCode = done
export const preloadData = async (): Promise<{
  type: 'loaded'
  status: number
  data: Record<string, unknown>
}> => ({
  type: 'loaded',
  status: 200,
  data: {},
})
export const afterNavigate = none
export const beforeNavigate = none
export const onNavigate = none
export const disableScrollHandling = none
export const pushState = none
export const replaceState = none
