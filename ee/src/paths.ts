/** Every filesystem location ee owns. One place, so tests and docs agree. */
export const PATHS = {
  root: '/var/lib/ee',
  company: '/var/lib/ee/company',
  releases: '/var/lib/ee/releases',
  workloads: '/var/lib/ee/workloads',
  journal: '/var/lib/ee/journal.json',
  secrets: '/var/lib/ee/secrets.enc',
  /** Short-lived ssh material (deploy key + pinned known_hosts) for one git call; 0700, emptied after. */
  sshTmp: '/var/lib/ee/ssh-tmp',
  /** Root-only scratch for one source commit (a temp git index, syntax-check copies); 0700, removed after. */
  sourcesTmp: '/var/lib/ee/sources-tmp',
  masterKey: '/etc/ee/master.key',
  runtimes: '/opt/ee/runtimes',
  envDir: '/run/ee/env',
  /** Root-only env files for one build step each (removed right after). */
  buildEnvDir: '/run/ee/build-env',
  controlSocketDir: '/run/ee/control',
  /** Each company module's egress socket (egress.ts): /run/ee/egress/<id>/egress.sock, bind-mounted into its unit. */
  egressDir: '/run/ee/egress',
  controlSocket: '/run/ee/control/ee.sock',
  unitDir: '/etc/systemd/system',
  caddyConfig: '/etc/caddy/ee.json',
  caddyAdminSocket: '/run/caddy/admin.sock',
  /**
   * Caddy's data directory (certificates, ACME account, locks). The default of the
   * Debian package's caddy user ($HOME/.local/share/caddy), pinned in the rendered
   * config so ee reads certificates from where Caddy writes them (certificates.ts).
   */
  caddyStorage: '/var/lib/caddy/.local/share/caddy',
  postgresSocketDir: '/var/run/postgresql',
  /** Backup run records (plan/phase-backups.md); config + key live sealed in the secret store. */
  backupRuns: '/var/lib/ee/backups.json',
  /** The last check/restore job from Settings → Backups (backup/restore.ts); outlives the restore's restart. */
  restoreState: '/var/lib/ee/restore.json',
  /** The last update from Settings → Updates (upgrade-job.ts); outlives the update's restarts. */
  upgradeState: '/var/lib/ee/upgrade.json',
  /** Managed boxes: the company's domain claims as the control plane last sent them (fleet/claims.ts). */
  fleetClaims: '/var/lib/ee/fleet-claims.json',
  /** Managed boxes: the planned update the control plane last announced (fleet/release-plan.ts). */
  fleetReleasePlan: '/var/lib/ee/fleet-release-plan.json',
  /** Managed boxes: the free hosted address the control plane last sent + the public host the fleet added (fleet/hosted-address.ts). */
  fleetHostedAddress: '/var/lib/ee/fleet-hosted-address.json',
  /** Managed boxes: the last report that left the box, for the company to read (fleet/activity.ts). */
  fleetLastReport: '/var/lib/ee/fleet-last-report.json',
  /** Root-only scratch for one backup/restore run (emptied after). */
  backupTmp: '/var/lib/ee/backup-tmp',
  /**
   * Drive app previews (previews.ts): incoming/ holds ee's root-only copies of
   * the kernel's snapshots; <id>-<ms>/ is one run's working dir (owned by
   * ee-preview). Wiped on every ee start: previews are never restored.
   */
  previews: '/var/lib/ee/previews',
  /** npm / corepack / pnpm / yarn caches the preview installs share (owned by ee-preview; kept across runs). */
  previewCache: '/var/lib/ee/preview-cache',
  /**
   * The co-workers' browser (browser/service.ts): profiles/<co-worker id>/ is one co-worker's
   * signed-in profile (ee-browser, 0700; only its own unit sees it); requests.json holds the open
   * sign-in requests. Not backed up: sign-ins stay on this server.
   */
  browser: '/var/lib/ee/browser',
  /** The os workload's persistent state (Drive under drive/, the agent under agent/). */
  osState: '/var/lib/ee-state/os',
  /**
   * Modules (plan/phase-upgrades-u2.md §5, modules.ts): ee's store of receipted
   * bundles, /var/lib/ee/modules/<id>/<bundleSha256>.tar.gz (root, 0600; the
   * contract's MODULE_BUNDLE_STORE). Backed up: a restore runs the same bytes.
   */
  moduleBundles: '/var/lib/ee/modules',
  /** Where the kernel hands a bundle over (`${osState}/module-bundles`, the contract's MODULE_BUNDLE_HANDOFF_DIR). */
  moduleHandoff: '/var/lib/ee-state/os/module-bundles',
  /** The kernel's module repo (one folder per module; plan/phase-upgrades-u2.md §3). Backed up. */
  moduleRepo: '/var/lib/ee-state/os/module-repo',
  /** ee's runtime record of each module (what runs, why it failed). Never authoritative, like the journal. */
  moduleState: '/var/lib/ee/modules-state.json',
} as const

export const CONTROL_GROUP = 'ee-control'
