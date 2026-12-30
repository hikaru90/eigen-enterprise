import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

type In = { locale?: Locale }

/** Plain-language copy for every tool the kernel gates (modules/index APPROVAL_REQUIRED_TOOLS, plus always-ask tools). */
const APPROVAL_ACTION_COPY: Readonly<Record<string, (o: In) => string>> = {
  'email.send_mail': (o) => m.approval_action_email_send_mail({}, o),
  'email.domain_add': (o) => m.approval_action_email_domain_add({}, o),
  'email.domain_recheck': (o) => m.approval_action_email_domain_recheck({}, o),
  'email.sender_add': (o) => m.approval_action_email_sender_add({}, o),
  'email.send_template': (o) => m.approval_action_email_send_template({}, o),
  'email.contact_add': (o) => m.approval_action_email_contact_add({}, o),
  'email.suppression_add': (o) => m.approval_action_email_suppression_add({}, o),
  'email.suppression_remove': (o) => m.approval_action_email_suppression_remove({}, o),
  'brand.set_activate': (o) => m.approval_action_brand_set_activate({}, o),
  'brand.visual_set_activate': (o) => m.approval_action_brand_visual_set_activate({}, o),
  'website.publish_page': (o) => m.approval_action_website_publish_page({}, o),
  'website.delete_page': (o) => m.approval_action_website_delete_page({}, o),
  'browser.click': (o) => m.approval_action_browser_click({}, o),
  'browser.type': (o) => m.approval_action_browser_type({}, o),
  'browser.choose': (o) => m.approval_action_browser_choose({}, o),
  'browser.commit': (o) => m.approval_action_browser_commit({}, o),
  'browser.upload': (o) => m.approval_action_browser_upload({}, o),
  'browser.download': (o) => m.approval_action_browser_download({}, o),
  'settings.update': (o) => m.approval_action_settings_update({}, o),
  'repo.merge': (o) => m.approval_action_repo_merge({}, o),
  'kernel.module_deactivate': (o) => m.approval_action_kernel_module_deactivate({}, o),
  'kernel.module_release_install': (o) => m.approval_action_kernel_module_release_install({}, o),
  'kernel.module_release_rollback': (o) => m.approval_action_kernel_module_release_rollback({}, o),
  'modules.store_install': (o) => m.approval_action_modules_store_install({}, o),
  'modules.store_add': (o) => m.approval_action_modules_store_add({}, o),
  'modules.store_withdraw': (o) => m.approval_action_modules_store_withdraw({}, o),
  'website.github_connect_repo': (o) => m.approval_action_website_github_connect_repo({}, o),
  'website.github_disconnect_repo': (o) => m.approval_action_website_github_disconnect_repo({}, o),
}

/** The gated action in plain words; a tool without copy still names itself. `locale` names a language other than the ambient one. */
export function approvalActionLabel(tool: string, locale?: Locale): string {
  const o = locale ? { locale } : {}
  return APPROVAL_ACTION_COPY[tool]?.(o) ?? m.approval_action_run({ tool }, o)
}

/**
 * What exactly waits for the yes: a co-worker's step on a website names the site and the button or
 * field, everything else reads as its plain action. The element's name is the site's own word for
 * it, checked again when the step runs (browser.commit), so it is always quoted.
 */
export function approvalRequestLabel(request: { toolName: string; input: unknown }, locale?: Locale): string {
  const o = locale ? { locale } : {}
  const i = (request.input ?? {}) as Record<string, unknown>
  const site = typeof i.page === 'string' && URL.canParse(i.page) ? new URL(i.page).host : ''
  const element = typeof i.element === 'string' ? i.element.replace(/\s+/g, ' ').trim() : ''
  if (site && request.toolName === 'browser.upload') return m.approval_step_browser_upload({ site }, o)
  if (site && element && request.toolName === 'browser.commit') {
    if (i.action === 'click') return m.approval_step_browser_click({ element, site }, o)
    if (i.action === 'type') return m.approval_step_browser_type({ element, site }, o)
    if (i.action === 'choose' && typeof i.option === 'string') return m.approval_step_browser_choose({ option: i.option, element, site }, o)
  }
  return approvalActionLabel(request.toolName, locale)
}
