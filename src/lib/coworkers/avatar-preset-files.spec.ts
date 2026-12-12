import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// The core serves the co-worker avatar presets as static files (static/avatars/coworkers/<id>.svg); the
// coworkers module (its own repo) only names them. This is the file half of its preset check, which needs
// the core's static/ — the ids are the module's COWORKER_AVATAR_PRESET_IDS (modules/coworkers/avatar-presets.ts),
// listed here because the module's published types do not carry them.
const PRESET_IDS = ['prism', 'orbit', 'blocks', 'arch', 'signal', 'mosaic', 'beacon', 'ribbon']
const ROOT = path.resolve(import.meta.dirname, '../../..')
const CI_HEX = new Set(['#111111', '#FF4632', '#A3D8F4', '#B8E9D0', '#FFC107', '#FE86B1', '#F7F5F0'])

describe('co-worker avatar preset files (static/avatars/coworkers)', () => {
  it('has a static SVG for each of the 8 presets in the eigenEnterprise CI palette, one accent each', () => {
    expect(PRESET_IDS).toHaveLength(8)
    for (const id of PRESET_IDS) {
      const svg = readFileSync(path.join(ROOT, 'static', 'avatars', 'coworkers', `${id}.svg`), 'utf8')
      expect(svg).toContain('<svg')
      expect(svg).toContain('viewBox="0 0 256 256"')
      expect(svg.toLowerCase()).not.toContain('<script')
      const hexes = svg.match(/#[0-9A-Fa-f]{6}/g) ?? []
      expect(hexes.length).toBeGreaterThan(1)
      for (const hex of hexes) {
        expect(CI_HEX.has(hex.toUpperCase()), `${id}.svg uses non-CI color ${hex}`).toBe(true)
      }
      // Restrained: a neutral stage (ink + paper) with one small accent, never a stack of brights.
      const accents = new Set(hexes.map((h) => h.toUpperCase()).filter((h) => h !== '#111111' && h !== '#F7F5F0'))
      expect(accents.size, `${id}.svg uses ${accents.size} accent colors`).toBe(1)
    }
  })
})
