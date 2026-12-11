import { describe, expect, it } from 'vitest'
import { WEBSITE_TOOL_NAMES, websiteManifest } from './manifest'
import { InMemoryWebsiteStore } from './store'
import { createWebsiteTools } from './tools'

describe('websiteManifest', () => {
  it('owns the namespaced website tool names', () => {
    expect(websiteManifest.id).toBe('website')
    expect(websiteManifest.version).toBe('0.2.0')
    expect(websiteManifest.tools.slice(0, WEBSITE_TOOL_NAMES.length)).toEqual([...WEBSITE_TOOL_NAMES])
    expect([...WEBSITE_TOOL_NAMES].every((name) => name.startsWith('website.'))).toBe(true)
    expect(websiteManifest.toolNamespaces).toEqual(['website', 'substrate', 'github'])
  })
})

describe('createWebsiteTools', () => {
  const tools = createWebsiteTools({ store: new InMemoryWebsiteStore(), classify: async () => ({ audience: 'public_website', reason: 'x' }) })
  const byName = new Map(tools.map((t) => [t.name, t]))

  it('builds exactly the manifest tools with correct audit classes', () => {
    expect(tools.map((t) => t.name).sort()).toEqual([...WEBSITE_TOOL_NAMES].sort())
    expect(byName.get('website.create_page')?.auditClass).toBe('mutate')
    expect(byName.get('website.update_page')?.auditClass).toBe('mutate')
    expect(byName.get('website.publish_page')?.auditClass).toBe('mutate')
    expect(byName.get('website.delete_page')?.auditClass).toBe('mutate')
    // Deleting is irreversible: destructive, and always a person's decision (any approval mode).
    expect(byName.get('website.delete_page')?.approvalRisk).toBe('destructive')
    expect(byName.get('website.delete_page')?.approvalAlways).toBe(true)
    expect(byName.get('website.get_page')?.auditClass).toBe('read')
    expect(byName.get('website.list_pages')?.auditClass).toBe('read')
    for (const descriptor of tools) {
      expect(descriptor.module).toBe('website')
      expect(descriptor.permission.roles).toEqual(['admin', 'agent'])
    }
  })

  it('validates inputs with zod (slug/title/body required, kind/visibility enum)', () => {
    const create = byName.get('website.create_page')?.inputSchema
    expect(create?.safeParse({ slug: 'a', title: 't', body: 'b' }).success).toBe(true)
    expect(create?.safeParse({ slug: 'a', title: 't' }).success).toBe(false)
    expect(
      create?.safeParse({ slug: 'a', title: 't', body: 'b', kind: 'doc', visibility: 'public' })
        .success,
    ).toBe(true)
    expect(
      create?.safeParse({ slug: 'a', title: 't', body: 'b', kind: 'brochure' }).success,
    ).toBe(false)

    const publish = byName.get('website.publish_page')?.inputSchema
    expect(publish?.safeParse({ slug: 'a', visibility: 'public' }).success).toBe(true)
    expect(publish?.safeParse({ slug: 'a', visibility: 'draft' }).success).toBe(false)
    expect(publish?.safeParse({ slug: 'a' }).success).toBe(false)

    const update = byName.get('website.update_page')?.inputSchema
    expect(update?.safeParse({ slug: 'a', title: 'new' }).success).toBe(true)
    expect(update?.safeParse({ slug: 'a' }).success).toBe(true)
    expect(update?.safeParse({ title: 'new' }).success).toBe(false)

    const list = byName.get('website.list_pages')?.inputSchema
    expect(list?.safeParse({}).success).toBe(true)
    expect(list?.safeParse({ visibility: 'public' }).success).toBe(true)
    expect(list?.safeParse({ visibility: 'nope' }).success).toBe(false)
  })
})


describe('the website is the public site: tool descriptions route internal documents away', () => {
  const tools = createWebsiteTools({ store: new InMemoryWebsiteStore(), classify: async () => ({ audience: 'public_website', reason: 'x' }) })
  const summary = (name: string) => tools.find((t) => t.name === name)!.summary

  it.each(['website.create_page', 'website.update_page', 'website.publish_page'])(
    '%s says the website is public-only and names the Drive and Memory › Documents tools',
    (name) => {
      expect(summary(name)).toMatch(/public website/i)
      expect(summary(name)).toMatch(/internal documents/i)
      expect(summary(name)).toContain('drive.create_document')
      expect(summary(name)).toContain('memory.create_text_file')
    },
  )

  it('private is a draft of a public page, not a store for internal documents', () => {
    expect(summary('website.create_page')).toMatch(/private = an unpublished draft/i)
  })
})

// Through the core's registry pipeline (audit, vcs, approval) and the internal-document guard there:
// modules/website-pipeline.spec.ts.
