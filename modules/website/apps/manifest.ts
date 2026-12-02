/** Website → Apps tool names (namespace `website`, plan/phase-platform.md step 3). */
export const APP_TOOL_NAMES = [
  'website.app_list',
  'website.app_get',
  'website.app_logs',
  'website.app_deploy_status',
  'website.app_diagnose',
  'website.app_suggest_contract',
  'website.app_deploy',
  'website.app_env_set',
  'website.app_env_delete',
  // Reading a sealed value back: human only, never the agent.
  'website.app_env_reveal',
  'website.app_remove',
  'website.app_auto_deploy',
  // Per-app domains (plan/phase-website-apps-ux.md D-W2): human-only, never agent-gated.
  'website.app_domain_set',
  'website.app_domain_remove',
  // "Allow this app to send email": human-only; mints/revokes the app's mail-only key.
  'website.app_mail_enable',
  'website.app_mail_disable',
] as const

/**
 * Deploying an app and setting its env change the server: the agent may do it only through the
 * approval gate (owner decision 3, plan/phase-platform.md; D11). The website manifest's approvalGated.
 */
export const APP_AGENT_GATED_TOOLS = [
  'website.app_deploy',
  'website.app_env_set',
  'website.app_env_delete',
] as const
