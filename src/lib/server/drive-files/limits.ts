/**
 * Drive's upload limits, core-owned: Drive, the Messages composer and the Drive area's header (core
 * layout) read them (plan/phase-module-releases.md §10 step 5). They live in the official-module SDK
 * (contracts/sdk/official/drive-source.ts) so official modules read the same rule.
 */
export {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_UPLOAD_BYTES,
  formatBytes,
  resolveMaxFileBytes,
  resolveMaxUploadBytes,
} from '../../../../contracts/sdk/official/drive-source'
