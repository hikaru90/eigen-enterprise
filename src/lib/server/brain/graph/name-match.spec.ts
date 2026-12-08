import { describe, expect, it } from 'vitest'
import { compareNames, NamePairs, type NamedEntity, type NamedKind } from './name-match'

/** Made-up names in the shapes real duplicates and real non-duplicates had (2026-12-08). */
const check = (want: string, kind: NamedKind, pairs: Array<[string, string]>) =>
  it.each(pairs)(`${kind} ${want}: “%s” / “%s”`, (a, b) => {
    expect(compareNames(kind, a, b)).toBe(want)
    expect(compareNames(kind, b, a)).toBe(want)
  })

describe('compareNames: identical needs no model', () => {
  check('identical', 'person', [
    ['Ada Lovelace', ' ada  lovelace '],
    ['Jörg Müller', 'Joerg Mueller'],
    ['María López', 'Maria Lopez'],
    ['Dr. Ada Lovelace', 'Ada Lovelace'],
    ['Prof. Dr. Ada Lovelace', 'Dr. Ada Lovelace'],
  ])
  check('identical', 'organisation', [
    ['SouthBayFarmers', 'South Bay Farmers'],
    ['https://www.example.com/', 'example.com'],
    ['Acme GmbH', 'ACME GmbH.'],
  ])
})

describe('compareNames: possible goes to the decision model', () => {
  check('possible', 'person', [
    ['Karsten Heinemann', 'Heinemann Karsten'],
    ['Karsten Heinemann', 'Karsten Heinemnan'],
    ['Matt Slade', 'Matthew Slade'],
    ['Max', 'Maximilian Sprung'],
    ['A.Beyer', 'Beyer'],
    ['Alex B.', 'Alex Brown'],
    ['Frau Holt', 'Holt'],
    ['mueller', 'Bernhard Müller'],
    ['Christian Schult', 'Christian Schulz'],
  ])
  check('possible', 'organisation', [
    ['Technische Universität Berlin', 'TU Berlin'],
    ['European Space Agency', 'ESA'],
    ['Hochschule für Technik und Wirtschaft Berlin', 'HTW Berlin'],
    ['German Aerospace Center (DLR)', 'DLR'],
    ['Atlas Scientic LLC', 'Atlas Scientific'],
    ['Maritimes Cluster Nord Deutschland', 'Maritimes Cluster Nord'],
    ['One Tea S.R.L.', 'One Tea S.R.L. (Polen)'],
    ['Qonto Bank', 'Qonto'],
    ['Acme GmbH', 'Acme'],
  ])
})

describe('compareNames: different names are never a pair', () => {
  check('none', 'person', [
    ['Max', 'Alex'],
    ['Anne-Kathrin', 'Katja Mold'],
    ['Julie Maguire', 'Julia Lange'],
    ['Heiko', 'Steinhagen'],
    ['S. Lange', 'Julia Lange'],
    ['F.Petersen', 'Jan Peter'],
    ['Henk-Jan Bock', 'Jan Peter'],
    ['Lisa Ey-Roth', 'Lisa Rost'],
    ['Frau Holt', 'Frau Eich'],
    ['P4 (andere Wahl)', 'P5 (andere Wahl)'],
  ])
  check('none', 'organisation', [
    ['LKM GmbH', 'Joscha Hasen GmbH'],
    ['Mercedes-Benz AG', 'Porsche'],
    ['Commerzbank AG', 'HypoVereinsbank'],
    ['AG Kiel', 'FH Kiel'],
    ['Sparkasse zu Lübeck', 'Lübeck'],
    ['UG (haftungsbeschränkt)', 'Acme Blue UG (haftungsbeschränkt)'],
    ['Acme Ventures UG', 'Acme Labs UG'],
    ['AdvInno GmbH', 'Indeed Innovation GmbH'],
    ['Amtsgericht Potsdam', 'Amtsgericht Hamburg'],
  ])
  it('a name without letters or digits matches nothing', () => {
    expect(compareNames('person', '—', '…')).toBe('none')
  })
  it('keeps names in other scripts apart', () => {
    expect(compareNames('person', '山田太郎', '鈴木一郎')).toBe('none')
    expect(compareNames('person', '山田 太郎', '山田太郎')).toBe('identical')
  })
})

describe('NamePairs', () => {
  const e = (id: string, label: string, over: Partial<NamedEntity> = {}): NamedEntity => ({
    id,
    label,
    kind: 'person',
    member: false,
    ...over,
  })
  it('finds pairs a < b of one kind, never two members', async () => {
    const pairs = await new NamePairs().update([
      e('b', 'Matthew Slade'),
      e('a', 'Matt Slade'),
      e('c', 'Matt Slade', { kind: 'organisation' }),
      e('d', 'Eve Stone', { member: true }),
      e('e', 'Eve Stone', { member: true }),
    ])
    expect(pairs).toEqual([{ a: 'a', b: 'b' }])
  })
  it('follows new, renamed and gone entries', async () => {
    const names = new NamePairs()
    expect(await names.update([e('a', 'Matt Slade'), e('b', 'Eve')])).toEqual([])
    expect(await names.update([e('a', 'Matt Slade'), e('b', 'M. Slade')])).toEqual([
      { a: 'a', b: 'b' },
    ])
    const three = [e('a', 'Matt Slade'), e('b', 'Eve'), e('c', 'Slade')]
    expect(await names.update(three)).toEqual([{ a: 'a', b: 'c' }])
    expect(await names.update(three.slice(0, 2))).toEqual([])
  })
})
