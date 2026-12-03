import type { RepoAuthKind } from '../../../../../github/repos-store'
import { m } from '$lib/paraglide/messages.js'

/**
 * The app page's one sentence on when this app deploys (decision D-3):
 * only GitHub-App repos with push-to-deploy on deploy by themselves; every
 * other repo (public link, deploy key) needs a Redeploy after each push, and
 * the page says so plainly.
 */
export function deployModeText(app: { autoDeploy: boolean; authKind: RepoAuthKind }): string {
  if (app.autoDeploy) return m.website_deploy_mode_auto()
  const why =
    app.authKind === 'github_app'
      ? m.website_deploy_mode_why_app_off()
      : m.website_deploy_mode_why_no_events()
  return m.website_deploy_mode_manual({ why })
}
