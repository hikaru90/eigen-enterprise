/**
 * What a Drive page refreshes after a change, instead of `invalidateAll()`
 * (which reruns every load on the page — the shell's too — and made the page
 * wait seconds after each upload): `DRIVE_LISTING` reruns the listing pages'
 * loads (each calls `depends(DRIVE_LISTING)`), `DRIVE_STORAGE` the Drive
 * layout's storage figure (src/routes/(nucleus)/drive/+layout.server.ts, which
 * spells the same key: the core never imports a module).
 */
export const DRIVE_LISTING = 'drive:listing'
export const DRIVE_STORAGE = 'drive:storage'
