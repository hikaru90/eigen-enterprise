/**
 * Opening a co-worker's profile panel from anywhere in the app, an island included (Messages opens it
 * from a co-worker's name). The panel is the core's (coworker-profile-panel.svelte: it reads
 * /api/coworkers/<id>/profile); the nucleus layout renders it when this event arrives. An island
 * cannot render the core's component itself (the panel's types reach server code), so it asks the
 * page: a plain DOM event on the window, browser only.
 */
export const COWORKER_PROFILE_EVENT = 'ee:coworker-profile'

export type CoworkerProfileRequest = { coworkerId: string }

export function openCoworkerProfile(coworkerId: string, win: Pick<Window, 'dispatchEvent'> = window): void {
  win.dispatchEvent(new CustomEvent<CoworkerProfileRequest>(COWORKER_PROFILE_EVENT, { detail: { coworkerId } }))
}
