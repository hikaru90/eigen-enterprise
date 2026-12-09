import { describe, expect, it } from 'vitest'
import { createMissingModuleRolesSql, moduleRolesInToc } from './module-roles.ts'

// A real `pg_restore --list` of a company database with one module schema (pg_dump 18).
const TOC = `;
; Archive created at 2026-12-09 13:50:01 CET
;     dbname: os
;
7; 2615 4883508 SCHEMA - drizzle os
3364; 0 0 ACL - SCHEMA drizzle os
6; 2615 4883500 SCHEMA - mod_x_time_tracking mod_x_time_tracking
9; 2615 4883600 SCHEMA - mod_contacts mod_contacts
218; 1259 4883509 TABLE drizzle __ee_module_migrations os
217; 1259 4883501 TABLE mod_x_time_tracking entries mod_x_time_tracking
3355; 0 4883501 TABLE DATA mod_x_time_tracking entries mod_x_time_tracking
3209; 2606 4883507 CONSTRAINT mod_x_time_tracking entries entries_pkey mod_x_time_tracking
3354; 3256 4883514 POLICY drizzle __ee_module_migrations mod_x_time_tracking os
219; 1259 4883700 TABLE public mod_lookalike os
220; 1255 4883800 FUNCTION public f(integer, text) os
`

describe('module roles in a dump', () => {
  it('reads the mod_* roles the table of contents names (owners and module schemas), nothing else', () => {
    expect(moduleRolesInToc(TOC)).toEqual(['mod_contacts', 'mod_x_time_tracking'])
    expect(moduleRolesInToc(';\n; nothing\n')).toEqual([])
  })

  it('creates only missing roles, bare, and refuses a name that is not a module role', () => {
    const sql = createMissingModuleRolesSql(['mod_contacts'])
    expect(sql).toBe(
      `DO $ee$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mod_contacts') THEN CREATE ROLE "mod_contacts" NOLOGIN; END IF; END $ee$;`,
    )
    expect(() => createMissingModuleRolesSql(['mod_x"; DROP ROLE os; --'])).toThrow(/not a module role/)
    expect(() => createMissingModuleRolesSql(['os'])).toThrow(/not a module role/)
  })
})
