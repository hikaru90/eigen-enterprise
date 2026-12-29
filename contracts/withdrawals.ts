/**
 * Withdrawn contract items: tools the owner decided to remove now, instead of waiting for the end of a
 * deprecation window and a new CORE_API_VERSION major (which would make every module that declares the
 * current major refuse to load).
 *
 * The exception is narrow on purpose, and the gate (contracts/classify.ts) holds it to that:
 *  - an entry names ONE whole tool, exactly (`tool:<name>`): no field, event, slot or pattern;
 *  - only the owner approves one. `approvedOn` is the day they did, `reason` says why nobody loses
 *    something they use;
 *  - it covers only that tool's removal. A listed tool that is still registered is a violation, so an
 *    entry can never excuse a changed input or output;
 *  - every other breaking change keeps the rules of contracts/deprecations.ts: declared, its window
 *    ended, and a major bump.
 *
 * An entry stays after the removal: it is the record of why the tool left within a major.
 */
export type Withdrawal = {
  /** The removed tool, exactly: `tool:<name>`. */
  item: string
  /** The day (YYYY-MM-DD) the owner approved removing it without a window. */
  approvedOn: string
  /** Why it may go now. */
  reason: string
}

const HUBS_MOVED =
  "The makers' hubs run on eigenEnterprise Cloud since 2026-12-16; their modules left the core release. " +
  'They were never switched on for a company, and drizzle/0295 switched them off on every install.'
const HANDOVER_GONE =
  'Handover was removed for people on 2026-11-28 (owner); its tools were what was left of it. Nothing replaces them.'
const STYLE_GALLERY_GONE =
  'The style gallery left Brand (owner, 2026-12-22): a style is extracted or adapted; brand.style_adapt and brand.style_use do what choosing did.'
const DRIVE_KEEPS =
  'Drive only soft-deletes (owner, 2026-12-29): items stay in the trash until they are restored, and nobody can delete them for good. drive.trash and drive.restore stay.'

const withdrawn = (reason: string, approvedOn: string, names: readonly string[]): Withdrawal[] =>
  names.map((name) => ({ item: `tool:${name}`, approvedOn, reason }))

export const WITHDRAWALS: readonly Withdrawal[] = [
  ...withdrawn(HUBS_MOVED, '2026-12-22', [
    'connect_hub.status',
    'contribute_hub.get',
    'contribute_hub.list',
    'contribute_hub.revoke_install',
    'module_hub.file',
    'module_hub.get',
    'module_hub.list',
    'module_hub.summarize',
    'module_hub.tree',
    'module_hub.version',
    'trace_hub.get',
    'trace_hub.list',
    'trace_hub.release_health',
    'trace_hub.stats',
  ]),
  ...withdrawn(HANDOVER_GONE, '2026-12-22', [
    'handover.add_entry',
    'handover.assign_entry',
    'handover.create',
    'handover.delete',
    'handover.draft_entry',
    'handover.get',
    'handover.list',
    'handover.remove_entry',
    'handover.update_entry',
  ]),
  ...withdrawn(STYLE_GALLERY_GONE, '2026-12-22', ['brand.picker_choose']),
  ...withdrawn(DRIVE_KEEPS, '2026-12-29', ['drive.delete_forever', 'drive.delete_forever_many']),
]
