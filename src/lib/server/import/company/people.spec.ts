import { describe, expect, it } from 'vitest'
import { assignmentsComplete, checkAssignments, exportedPeople, preselect } from './people'
import { IdRewriter } from './remap'
import { contentTables, InstallNotEmptyError } from './tables'

const people = exportedPeople([
  { id: 'old-bo', name: 'Bo', email: 'BO@old.test', kind: 'human', role: 'member' },
  { id: 'old-ada', name: 'Ada', email: 'ada@old.test', kind: 'human', role: 'owner' },
  { id: 'cw', name: 'Scout', email: 'scout@coworker', kind: 'coworker', role: 'member' },
])
const members = [
  { id: 'm-ada', name: 'Ada', email: 'ada@old.test', role: 'owner' },
  { id: 'm-cy', name: 'Cy', email: 'cy@new.test', role: 'admin' },
]

describe('exported people', () => {
  it('are the human users of the archive; AI co-workers are content, not people', () => {
    expect(people.map((p) => p.id)).toEqual(['old-ada', 'old-bo'])
  })

  it('a member with the same email is suggested, nobody else', () => {
    expect(preselect(people, members)).toEqual({ 'old-ada': 'm-ada' })
  })

  it('the import is ready only when every person has a member that exists; several people may share one', () => {
    expect(assignmentsComplete(checkAssignments(people, members, { 'old-ada': 'm-ada' }))).toBe(false)
    expect(checkAssignments(people, members, { 'old-ada': 'm-ada' }).unassigned.map((p) => p.id)).toEqual(['old-bo'])
    expect(assignmentsComplete(checkAssignments(people, members, { 'old-ada': 'm-cy', 'old-bo': 'm-cy' }))).toBe(true)
    expect(checkAssignments(people, members, { 'old-ada': 'm-gone', 'old-bo': 'm-cy', ghost: 'm-cy' })).toMatchObject({
      unknownPeople: ['ghost'],
      unknownMembers: ['m-gone'],
    })
  })
})

describe('IdRewriter', () => {
  it('rewrites a person’s id wherever it occurs, and a merged row’s id only where a value is that id', () => {
    const r = new IdRewriter({ 'old-ada': 'm-ada' })
    r.merge('kind-1', 'kind-9')
    expect(
      r.row({ user_id: 'old-ada', access_keys: ['user:old-ada', 'company'], audience: { kind: 'members', userIds: ['old-ada'] }, kind_id: 'kind-1', note: 'kind-1 stays' }),
    ).toEqual({ user_id: 'm-ada', access_keys: ['user:m-ada', 'company'], audience: { kind: 'members', userIds: ['m-ada'] }, kind_id: 'kind-9', note: 'kind-1 stays' })
  })
})

describe('the empty-install check', () => {
  it('counts company content only: setup and seeded tables are the new install’s own', () => {
    expect(contentTables(['user', 'company_ai', 'kernel_events', 'ontology_entity_kind', 'contacts', 'thought', 'mod_crm.records'])).toEqual([
      'contacts',
      'thought',
      'mod_crm.records',
    ])
  })

  it('names the tables that hold content', () => {
    expect(new InstallNotEmptyError(['contacts', 'thought']).message).toContain('contacts, thought')
  })
})
