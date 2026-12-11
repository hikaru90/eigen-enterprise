import { describe, expect, it } from 'vitest'
import { assertConnectionBudget, connectionBudget, coreConnectionsPerProcess } from './connection-budget'

describe('coreConnectionsPerProcess', () => {
  it('sums the pools at their defaults: 20 + 10 + 2×5 + auth 5 + LISTEN 1 + admin 10 = 56', () => {
    expect(coreConnectionsPerProcess({})).toBe(56)
  })

  it('follows the pool settings', () => {
    expect(coreConnectionsPerProcess({ DB_POOL_MAX: '30', DB_BACKGROUND_POOL_MAX: '5', DB_STATEMENT_POOL_MAX: '2' })).toBe(
      30 + 5 + 4 + 5 + 1 + 10,
    )
  })
})

describe('connectionBudget', () => {
  it('two core processes, every module role at its CONNECTION LIMIT, room for ops', () => {
    const b = connectionBudget({ corePerProcess: 56, moduleRoles: 20 })
    // 2 × 56 + 20 × 6 + 20 = 252
    expect(b.total).toBe(252)
    expect(b.lines.join('\n')).toContain('20 module roles × 6')
  })
})

describe('assertConnectionBudget', () => {
  const server = (max: number, reserved = 3) => async (setting: string) =>
    setting === 'max_connections' ? String(max) : setting === 'superuser_reserved_connections' ? String(reserved) : '0'

  it('passes when the worst case fits the server', async () => {
    await expect(assertConnectionBudget(server(300), { corePerProcess: 56, moduleRoles: 20 })).resolves.toMatchObject({
      total: 252,
      available: 297,
    })
  })

  it('refuses to start, with the arithmetic, when it does not (Postgres default 100)', async () => {
    await expect(assertConnectionBudget(server(100), { corePerProcess: 56, moduleRoles: 20 })).rejects.toThrow(
      /worst case 252 connections.*97 available \(max_connections 100 − 3 reserved\)/s,
    )
  })

  it('counts reserved_connections (Postgres 16) too', async () => {
    const pg16 = async (setting: string) =>
      ({ max_connections: '260', superuser_reserved_connections: '3', reserved_connections: '6' })[setting] ?? '0'
    await expect(assertConnectionBudget(pg16, { corePerProcess: 56, moduleRoles: 20 })).rejects.toThrow(/251 available/)
  })

  it('fails loud on a setting that is not a number', async () => {
    await expect(assertConnectionBudget(async () => 'lots', { corePerProcess: 56, moduleRoles: 20 })).rejects.toThrow(
      /max_connections/,
    )
  })
})
