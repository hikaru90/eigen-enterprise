import { describe, expect, it } from 'vitest'
import { moduleHref, PLUGIN_ROUTES } from '$lib/plugins/routes'
import { coworkerWhereOf } from './coworker-where'

describe('coworkerWhereOf', () => {
  it('places an AI co-worker in the tool’s module: its sidebar entry, at the module’s page, no item', () => {
    expect(coworkerWhereOf('drive')).toEqual({ area: 'drive', path: PLUGIN_ROUTES.drive?.page ?? moduleHref('drive'), item: null })
  })
})
