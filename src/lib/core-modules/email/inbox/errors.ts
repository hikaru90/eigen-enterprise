/** Inbox failures with their HTTP meaning. `not_found` also covers "not yours to read" (no existence leak). */
export class InboxError extends Error {
  constructor(
    readonly code: 'invalid' | 'taken' | 'not_found' | 'forbidden' | 'blocked' | 'not_kept' | 'conflict' | 'unavailable',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'InboxError'
  }
}

export const INBOX_ERROR_STATUS: Record<InboxError['code'], number> = {
  invalid: 400,
  taken: 409,
  /** A draft that was saved or is being sent elsewhere since this copy was read. */
  conflict: 409,
  forbidden: 403,
  not_found: 404,
  /** An attachment of a mail Amazon found a virus in (S4). */
  blocked: 403,
  /** An attachment of mail sent from the webmail: only its metadata is kept (S5). */
  not_kept: 410,
  /** Printing a thread needs the server's browser, and this install has none. */
  unavailable: 503,
}
