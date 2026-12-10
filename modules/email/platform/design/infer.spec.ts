import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { AnyDecisionKind } from '$lib/server/decisions/kind'
import type { DriveSideFileStore } from '$lib/ports/drive'
import { APP_DEFAULT_TOKENS } from '../templates/brand'
import type { OwlAiEvent } from './ai'
import { candidatesFor, inferDesignFromSite, KEEP, valueOfChoice } from './infer'
import { MailDesignService } from './service'
import { siteFacts } from './site-facts'
import { memoryMailDesignStore } from './store'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7])

function design() {
  const files = new Map<string, Uint8Array>()
  const blobs: DriveSideFileStore = {
    put: async (b) => {
      const sha256 = createHash('sha256').update(b).digest('hex')
      files.set(sha256, b)
      return { sha256, size: b.byteLength }
    },
    get: async (sha) => files.get(sha)!,
    remove: async (sha) => void files.delete(sha),
  }
  return new MailDesignService({
    store: memoryMailDesignStore(),
    emailStore: { listTemplates: async () => [], updateTemplate: async () => { throw new Error('unused') } },
    blobs: async () => blobs,
    baseBrand: async () => ({ source: 'app_default', companyName: 'Acme', tokens: { ...APP_DEFAULT_TOKENS } }),
    origin: () => 'https://os.acme.com',
  })
}

describe('candidatesFor / valueOfChoice', () => {
  const facts = siteFacts('.a{color:#0a2540;font-family:Inter;border-radius:6px}', [])
  it('offers the site’s values of one kind plus keeping the Brand’s', () => {
    expect(Object.keys(candidatesFor(facts, 'colors', '#111111'))).toEqual(['c0a2540', KEEP])
    expect(Object.keys(candidatesFor(facts, 'fonts', 'x'))).toEqual(['f0', KEEP])
    expect(Object.keys(candidatesFor(facts, 'radii', '4px'))).toEqual(['r6px', KEEP])
  })
  it('turns a choice back into an email value (fonts as a safe stack)', () => {
    expect(valueOfChoice(facts, 'c0a2540')).toBe('#0a2540')
    expect(valueOfChoice(facts, 'r6px')).toBe('6px')
    expect(valueOfChoice(facts, 'f0')).toBe("'Inter', 'Helvetica Neue', Arial, sans-serif")
    expect(valueOfChoice(facts, KEEP)).toBeNull()
  })
})

describe('inferDesignFromSite', () => {
  it('code reads the CSS, the decision model picks each value, the AI writes notes; only a proposal is saved', async () => {
    const pages: Record<string, { body: string | Buffer; type: string }> = {
      'https://acme.com': {
        type: 'text/html',
        body: '<html><head><link rel="apple-touch-icon" href="/icon.png"><link rel="stylesheet" href="/app.css"></head><body><h1>We make tea.</h1></body></html>',
      },
      'https://acme.com/app.css': { type: 'text/css', body: ':root{--brand:#0a2540} .btn{background:#0a2540;color:#ffffff} body{font-family:Inter}' },
      'https://acme.com/icon.png': { type: 'image/png', body: PNG },
    }
    const picks: string[] = []
    const d = design()
    const events: OwlAiEvent[] = []
    const proposal = await inferDesignFromSite(
      'acme.com',
      { userId: 'u1', emit: (e) => events.push(e) },
      {
        fetchUrl: async (url) => {
          const p = pages[url.replace(/\/$/, '')]
          if (!p) return { url, status: 404, contentType: 'text/plain', body: Buffer.from(''), truncated: false }
          return { url, status: 200, contentType: p.type, body: Buffer.from(p.body), truncated: false }
        },
        ai: {
          pick: async <I>(kind: AnyDecisionKind, input: I) => {
            const i = input as { token: string; candidates: Record<string, string> }
            picks.push(`${kind.id}:${i.token}`)
            if (i.token === 'primary') return 'c0a2540'
            if (i.token === 'font') return 'f0'
            return KEEP
          },
          write: async (input) => {
            input.onDelta('# Voice')
            return '# Voice\nCalm.'
          },
        },
        design: d,
      },
    )
    expect(picks).toContain('email.design_token:primary')
    expect(proposal.tokens).toEqual({ primary: '#0a2540', font: "'Inter', 'Helvetica Neue', Arial, sans-serif" })
    expect(proposal.notes).toBe('# Voice\nCalm.')
    expect(proposal.assetIds).toHaveLength(1)
    const view = await d.design()
    expect(view.proposal?.sourceUrl).toBe('https://acme.com')
    // Nothing applied until the admin accepts.
    expect(view.emailTokens).toEqual({})
    expect((await d.listAssets())[0]!.kind).toBe('logo')
  })
})
