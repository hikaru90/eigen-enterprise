import { error } from '@sveltejs/kit'
import { pluginOffMessage } from '$lib/plugins/routes'

/**
 * The switched-off page inside the shell (owner, 2026-12-20). The plugin gate
 * (./gate, a `handle` step) marks a page request of a switched-off plugin with
 * `locals.pluginOff`; the (nucleus) layout load then answers as usual — the
 * sidebar and top bar stay — and the first load of the plugin's own page
 * calls this before it touches any module code or data. It throws the 404
 * that (nucleus)/+error.svelte renders as the switched-off page, at the
 * plugin's own URL; the page's own data never loads or reaches the browser.
 *
 * Every page route a plugin owns passes through it (page-guard.spec.ts walks
 * the route tree): the official modules' page host ($lib/module-host/page),
 * and the first load of each core plugin's area (Email, Memory, Drive's rail,
 * the Assistant, /m/<id>).
 */
export function refuseSwitchedOffPage(locals: App.Locals): void {
  const off = locals.pluginOff
  if (off) error(404, { message: pluginOffMessage(off.name), pluginOff: off })
}
