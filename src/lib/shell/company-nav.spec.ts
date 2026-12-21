import { describe, expect, it } from 'vitest'
import { CAPABILITIES, canOpen, type Capabilities } from '$lib/access/capabilities'
import {
  COMPANY_SECTIONS,
  companyHome,
  companySections,
  currentCompanySection,
} from './company-nav'

const caps = (granted: readonly string[]) =>
  Object.fromEntries(CAPABILITIES.map((c) => [c, granted.includes(c)])) as Capabilities

const owner = caps(CAPABILITIES)
const member = caps([])

describe('company sub-navigation (Contribute 0e10c045: out of Settings into its own entry)', () => {
  it('holds Company, Members & invites, Org chart, AI Co-workers and Brand, at their existing addresses (d432ec2c, 8a2ddc1d)', () => {
    expect(COMPANY_SECTIONS.map((s) => [s.name, s.href])).toEqual([
      ['Company', '/settings/company'],
      ['Members & invites', '/settings/members'],
      ['Org chart', '/settings/org'],
      ['AI Co-workers', '/coworkers'],
      ['Brand', '/brand'],
      ['Company brain', '/m/memory/capture'],
      ['Business ledger', '/ledger/archive'],
    ])
  })
  it('a member sees only what they can open; the entry leads to the first of those', () => {
    expect(companySections(member).map((s) => s.id)).toEqual(['org', 'coworkers', 'brand', 'brain', 'ledger'])
    expect(companyHome(member)).toBe('/settings/org')
    expect(companyHome(owner)).toBe('/settings/company')
    for (const set of [owner, member]) {
      for (const s of companySections(set)) expect(canOpen(set, s.href)).toBe(true)
    }
  })
  it.each([
    ['/settings/company', 'company'],
    ['/settings/company/signals', 'company'],
    ['/settings/members', 'members'],
    ['/settings/org/u1', 'org'],
    ['/settings/coworkers', null],
    ['/coworkers', 'coworkers'],
    ['/coworkers/x', 'coworkers'],
    ['/brand', 'brand'],
    ['/brand/material', 'brand'],
    ['/brand/editor/s1', 'brand'],
    ['/brandnew', null],
    // The company brain is a Company tab (owner, 2026-12-04); its pages keep their addresses.
    ['/m/memory/capture', 'brain'],
    ['/m/memory/capture/intake', 'brain'],
    ['/m/memory/overview', 'brain'],
    ['/m/memory/settings', 'brain'],
    ['/m/memory/tasks', null],
    ['/m/memory/projects', null],
    ['/settings', null],
    ['/settings/llm', null],
  ])('%s -> %s', (path, id) => {
    expect(currentCompanySection(path)).toBe(id)
  })
})
