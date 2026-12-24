/**
 * What a module file may be, checked in the browser before it is sent (Settings → Modules › Add a module).
 * The same limit as a packed module bundle (contracts/module-bundle.ts, which only runs on a server; the
 * page's spec holds the two equal).
 */
export const MODULE_FILE_MAX_BYTES = 8 * 1024 * 1024
export const MODULE_FILE_ENDINGS = ['.zip', '.tar.gz', '.tgz'] as const

export function moduleFileProblem(file: { name: string; size: number }): 'ending' | 'empty' | 'size' | null {
  const name = file.name.toLowerCase()
  if (!MODULE_FILE_ENDINGS.some((ending) => name.endsWith(ending))) return 'ending'
  if (file.size === 0) return 'empty'
  return file.size > MODULE_FILE_MAX_BYTES ? 'size' : null
}
