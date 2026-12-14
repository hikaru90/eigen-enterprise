import type { PrivacyView } from './rule'

/**
 * The org chart (`org.chart`, the co-workers module's read) as privacy mode shows it to the core's
 * pages — Settings → Org, quick search, the member first run, the wiki's people pages: hidden
 * people are left out, nobody reports to a hidden person any more (the tree never points at a seat
 * that is not there), and a co-worker's accountable human, when hidden, reads "Hidden person".
 * Off: the chart unchanged. No database (the caller passes the viewer's rule).
 */

type Accountable = { id: string; name: string }

type OrgChartSeat = {
  id: string
  name: string
  image?: string | null
  reportsToUserId?: string | null
  reportsToUserIds?: string[]
  accountableHuman?: Accountable | null
  accountableHumans?: Accountable[]
}

export function presentOrgChart<T extends OrgChartSeat>(privacy: PrivacyView, people: readonly T[]): T[] {
  if (!privacy.on) return [...people]
  const shown = (id: string) => !privacy.isHidden(id)
  return privacy.visiblePeople(people).map((seat) => {
    const out: OrgChartSeat = { ...seat }
    if (seat.reportsToUserIds !== undefined) out.reportsToUserIds = seat.reportsToUserIds.filter(shown)
    if (seat.reportsToUserId !== undefined) {
      out.reportsToUserId =
        seat.reportsToUserId !== null && shown(seat.reportsToUserId)
          ? seat.reportsToUserId
          : (out.reportsToUserIds?.[0] ?? null)
    }
    if (seat.accountableHuman !== undefined && seat.accountableHuman !== null) {
      out.accountableHuman = privacy.maskPerson(seat.accountableHuman)
    }
    if (seat.accountableHumans !== undefined) out.accountableHumans = seat.accountableHumans.map((h) => privacy.maskPerson(h))
    return out as T
  })
}
