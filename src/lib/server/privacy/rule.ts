import { m } from '$lib/paraglide/messages.js'

/**
 * Privacy mode (plan phase-privacy-mode.md, P1–P6): a company-wide switch that hides people's
 * personal data from everyone who looks. This file is the rule alone — no database — so every
 * surface (core pages, kernel tools, the official-module SDK) applies the same one; `./live.ts`
 * reads the setting and the people it needs.
 *
 * With the mode on:
 *   - no member email address is shown where people are listed or picked: `presentPeople` keeps
 *     the field and sets it to `null` (one shape for every caller, typed `string | null`);
 *   - a hidden person (a human member not on the admin's shown list) is dropped from people lists
 *     and reads as "Hidden person", without a picture, where their name sits on content;
 *   - AI co-workers are never hidden (no personal data), and the viewer is never hidden from
 *     themself (their own name stays where the app shows "you").
 * With the mode off every helper returns its input unchanged: the app behaves exactly as before.
 */

/** The stored company setting: off, or on with the user ids of the people who stay shown. */
export type PrivacySetting = { on: boolean; shownUserIds: readonly string[] }

/** A member as the rule needs them: who, and whether a person or an AI co-worker. */
export type PrivacyPerson = { id: string; kind: 'human' | 'coworker' }

/** How a hidden person and a shown person without a name read (paraglide by default). */
export type PrivacyLabels = { hidden: () => string; unnamed: () => string }

export const PRIVACY_LABELS: PrivacyLabels = {
  hidden: () => m.privacy_hidden_person(),
  unnamed: () => m.privacy_unnamed_person(),
}

/** A listed person as privacy mode shows them: the same fields, the email possibly withheld (null). */
export type Presented<T extends { email: string }> = Omit<T, 'email'> & { email: string | null }

/** Reads the rule for one viewer (null: no viewer — background work, a company-wide page). */
export type PrivacyReader = (viewerId: string | null) => Promise<PrivacyView>

export type PrivacyView = {
  /** Whether privacy mode is on for the company. */
  readonly on: boolean
  /** A human member hidden from this viewer (never a co-worker, never the viewer, never with the mode off). */
  isHidden(id: string): boolean
  /** A people list as shown: hidden people dropped, every email withheld (null). Off: the same people, unchanged. */
  presentPeople<T extends { id: string; email: string }>(list: readonly T[]): Presented<T>[]
  /** A people list without email field, hidden people dropped. Off: the list unchanged. */
  visiblePeople<T extends { id: string }>(list: readonly T[]): T[]
  /**
   * How a person reads on content. Off: exactly as before — their name, else their email (the
   * fallback the callers had). On: "Hidden person" for a hidden person; a shown person's name,
   * never their email ("Unnamed person" when they have no name).
   */
  displayName(person: { id: string; name: string | null | undefined; email?: string | null }): string
  /** A name map (id → display name) with hidden people masked. Off: the same map. */
  maskNames(names: ReadonlyMap<string, string>): Map<string, string>
  /** A person's picture as shown: null for a hidden person. */
  imageOf(id: string, image: string | null): string | null
  /** A person on content ({id, name, image?}) as shown: a hidden person's name masked and picture dropped. */
  maskPerson<T extends { id: string; name: string; image?: string | null }>(person: T): T
}

/**
 * The privacy rule for one viewer. `people` are the company's current members (people and AI
 * co-workers): only a listed human can be hidden, so a former member (already shown as "Former
 * member", no name kept) or an id the company does not know is left as it is.
 */
export function privacyView(
  setting: PrivacySetting,
  people: readonly PrivacyPerson[],
  viewerId: string | null,
  labels: PrivacyLabels = PRIVACY_LABELS,
): PrivacyView {
  if (!setting.on) return PRIVACY_OFF
  const shown = new Set(setting.shownUserIds)
  const hidden = new Set(people.filter((p) => p.kind === 'human' && !shown.has(p.id) && p.id !== viewerId).map((p) => p.id))
  const isHidden = (id: string) => hidden.has(id)
  return {
    on: true,
    isHidden,
    presentPeople: (list) => withheld(list.filter((p) => !isHidden(p.id))),
    visiblePeople: (list) => list.filter((p) => !isHidden(p.id)),
    displayName: (person) => {
      if (isHidden(person.id)) return labels.hidden()
      const name = person.name?.trim()
      return name ? name : labels.unnamed()
    },
    maskNames: (names) => new Map([...names].map(([id, name]): [string, string] => [id, isHidden(id) ? labels.hidden() : name])),
    imageOf: (id, image) => (isHidden(id) ? null : image),
    maskPerson: (person) =>
      isHidden(person.id)
        ? ({ ...person, name: labels.hidden(), ...(person.image === undefined ? {} : { image: null }) } as typeof person)
        : person,
  }
}

/** Every email of a list withheld (privacy mode on). */
function withheld<T extends { email: string }>(list: readonly T[]): Presented<T>[] {
  return list.map((p) => ({ ...p, email: null }) as unknown as Presented<T>)
}

/** A list as it is, typed as shown (privacy mode off: the emails stay). */
function unchanged<T extends { email: string }>(list: readonly T[]): Presented<T>[] {
  return list.map((p) => p as unknown as Presented<T>)
}

/** The rule with privacy mode off: every helper returns what it was given. */
export const PRIVACY_OFF: PrivacyView = {
  on: false,
  isHidden: () => false,
  presentPeople: (list) => unchanged(list),
  visiblePeople: (list) => [...list],
  displayName: (person) => person.name || person.email || '',
  maskNames: (names) => new Map(names),
  imageOf: (_id, image) => image,
  maskPerson: (person) => person,
}

/** A reader that always answers "off" (specs of surfaces that are not about privacy mode). */
export const privacyOff: PrivacyReader = async () => PRIVACY_OFF
