import { describe, expect, it } from 'vitest'
import { presentOrgChart } from './org'
import { PRIVACY_OFF, privacyView, type PrivacyLabels, type PrivacyPerson } from './rule'

const labels: PrivacyLabels = { hidden: () => 'Hidden person', unnamed: () => 'Unnamed person' }

const PEOPLE: PrivacyPerson[] = [
  { id: 'u-owner', kind: 'human' },
  { id: 'u-mia', kind: 'human' },
  { id: 'u-early', kind: 'human' },
  { id: 'u-ada', kind: 'coworker' },
]

const LIST = [
  { id: 'u-owner', name: 'Olga Owner', email: 'olga@real.example', image: '/avatar/o' },
  { id: 'u-mia', name: 'Mia Northwind', email: 'mia@northwind.example', image: null },
  { id: 'u-early', name: '', email: 'early@real.example', image: '/avatar/e' },
  { id: 'u-ada', name: 'Ada', email: 'ada@coworkers.local', image: '/avatar/a' },
]

const on = (viewer: string | null = 'u-mia') => privacyView({ on: true, shownUserIds: ['u-mia'] }, PEOPLE, viewer, labels)

describe('privacy mode off', () => {
  it('changes nothing: same people, same emails, the name-else-email fallback as before', () => {
    const off = privacyView({ on: false, shownUserIds: ['u-mia'] }, PEOPLE, 'u-mia', labels)
    expect(off).toBe(PRIVACY_OFF)
    expect(off.on).toBe(false)
    expect(off.presentPeople(LIST)).toEqual(LIST)
    expect(off.visiblePeople(LIST)).toEqual(LIST)
    expect(off.isHidden('u-owner')).toBe(false)
    expect(off.displayName({ id: 'u-early', name: '', email: 'early@real.example' })).toBe('early@real.example')
    expect(off.maskNames(new Map([['u-owner', 'Olga Owner']]))).toEqual(new Map([['u-owner', 'Olga Owner']]))
    expect(off.imageOf('u-owner', '/avatar/o')).toBe('/avatar/o')
    expect(off.maskPerson(LIST[0])).toEqual(LIST[0])
  })
})

describe('privacy mode on', () => {
  it('lists drop hidden people and withhold every email (null), co-workers stay', () => {
    expect(on().presentPeople(LIST)).toEqual([
      { id: 'u-mia', name: 'Mia Northwind', email: null, image: null },
      { id: 'u-ada', name: 'Ada', email: null, image: '/avatar/a' },
    ])
    expect(on().visiblePeople(LIST).map((p) => p.id)).toEqual(['u-mia', 'u-ada'])
  })

  it('a hidden person is any human member not shown; never a co-worker, a former member or an unknown id', () => {
    const v = on()
    expect(v.isHidden('u-owner')).toBe(true)
    expect(v.isHidden('u-early')).toBe(true)
    expect(v.isHidden('u-mia')).toBe(false)
    expect(v.isHidden('u-ada')).toBe(false)
    expect(v.isHidden('u-former')).toBe(false)
  })

  it('the viewer is never hidden from themself', () => {
    const asOwner = on('u-owner')
    expect(asOwner.isHidden('u-owner')).toBe(false)
    expect(asOwner.displayName({ id: 'u-owner', name: 'Olga Owner', email: 'olga@real.example' })).toBe('Olga Owner')
    expect(asOwner.presentPeople(LIST).map((p) => [p.id, p.email])).toEqual([
      ['u-owner', null],
      ['u-mia', null],
      ['u-ada', null],
    ])
    // No viewer (background work, a company-wide page): only the shown list counts.
    expect(on(null).isHidden('u-owner')).toBe(true)
  })

  it('on content a hidden person reads "Hidden person" with no picture; a shown person never falls back to the email', () => {
    const v = on()
    expect(v.displayName({ id: 'u-owner', name: 'Olga Owner', email: 'olga@real.example' })).toBe('Hidden person')
    expect(v.displayName({ id: 'u-mia', name: 'Mia Northwind', email: 'mia@northwind.example' })).toBe('Mia Northwind')
    const nameless = privacyView({ on: true, shownUserIds: ['u-early'] }, PEOPLE, null, labels)
    expect(nameless.displayName({ id: 'u-early', name: '', email: 'early@real.example' })).toBe('Unnamed person')
    expect(v.maskPerson(LIST[0])).toEqual({ id: 'u-owner', name: 'Hidden person', email: 'olga@real.example', image: null })
    expect(v.maskPerson({ id: 'u-owner', name: 'Olga Owner' })).toEqual({ id: 'u-owner', name: 'Hidden person' })
    expect(v.maskPerson(LIST[1])).toBe(LIST[1])
    expect(v.imageOf('u-owner', '/avatar/o')).toBeNull()
    expect(v.imageOf('u-ada', '/avatar/a')).toBe('/avatar/a')
  })

  it('name maps mask hidden people and leave everyone else as named', () => {
    const names = new Map([
      ['u-owner', 'Olga Owner'],
      ['u-mia', 'Mia Northwind'],
      ['u-former', 'Former member'],
    ])
    expect(on().maskNames(names)).toEqual(
      new Map([
        ['u-owner', 'Hidden person'],
        ['u-mia', 'Mia Northwind'],
        ['u-former', 'Former member'],
      ]),
    )
  })
})

describe('presentOrgChart', () => {
  const chart = [
    { id: 'u-owner', name: 'Olga Owner', image: '/a/o', reportsToUserId: null, reportsToUserIds: [], accountableHuman: null, accountableHumans: [] },
    { id: 'u-mia', name: 'Mia Northwind', image: null, reportsToUserId: 'u-owner', reportsToUserIds: ['u-owner'], accountableHuman: null, accountableHumans: [] },
    {
      id: 'u-ada',
      name: 'Ada',
      image: '/a/a',
      reportsToUserId: 'u-owner',
      reportsToUserIds: ['u-owner', 'u-mia'],
      accountableHuman: { id: 'u-owner', name: 'Olga Owner', reason: 'chain' as const },
      accountableHumans: [{ id: 'u-owner', name: 'Olga Owner', reason: 'chain' as const }],
    },
  ]

  it('off: the chart unchanged', () => {
    expect(presentOrgChart(PRIVACY_OFF, chart)).toEqual(chart)
  })

  it('on: hidden seats leave, nobody reports to them, a hidden accountable human is masked', () => {
    const out = presentOrgChart(on('u-mia'), chart)
    expect(out.map((p) => p.id)).toEqual(['u-mia', 'u-ada'])
    expect(out[0]).toMatchObject({ reportsToUserId: null, reportsToUserIds: [] })
    expect(out[1]).toMatchObject({
      reportsToUserId: 'u-mia',
      reportsToUserIds: ['u-mia'],
      accountableHuman: { id: 'u-owner', name: 'Hidden person', reason: 'chain' },
      accountableHumans: [{ id: 'u-owner', name: 'Hidden person', reason: 'chain' }],
    })
  })
})
