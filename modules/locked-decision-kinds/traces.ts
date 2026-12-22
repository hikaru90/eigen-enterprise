import type { DecisionKindSpec } from '../../contracts/sdk/official'
import type { OpenField } from '../../contracts/sdk/official/trace-sets'

/**
 * Decision kinds of official modules that left for their own repos (modules.lock.json,
 * plan/phase-module-repos.md §3). The core's catalog (decision-kinds.ts) is built at load, before any
 * bundle is imported, and ctx.decisions refuses a kind it does not list, so the catalog keeps a copy
 * of the module's plain spec here. decision-kinds.spec.ts checks each copy against the locked bundle.
 */

/**
 * traces 1.x asked this before it sent a value to the makers. Nothing is sent and nothing asks it any
 * more; the kind stays so decisions already in the log still read, in the words they were asked with.
 */
export type TraceValueInput = { field: OpenField; value: string }
export type TraceValueChoice = 'usage_meta' | 'personal_or_content'
export const TRACE_VALUE_CHOICES = ['usage_meta', 'personal_or_content'] as const satisfies readonly TraceValueChoice[]

const FIELD_WORDS: Record<OpenField, string> = {
  tool: 'the name of a tool (an action of a software module) that was called',
  model: 'the id of the AI model a call was routed to',
}

export const TRACE_VALUE_DEF: DecisionKindSpec<TraceValueInput, TraceValueChoice> = {
  id: 'traces.trace_value',
  module: 'traces',
  title: 'Is this trace value usage metadata or company content?',
  instructions:
    'A company’s eigenEnterprise box wants to tell the makers of the product how the product behaved, without telling them anything about the company. The value below is from such a usage trace. Is it plain usage metadata about the software (a technical name), or does it name or reveal the company, a person, a customer, a project or any of their content?',
  choices: TRACE_VALUE_CHOICES,
  criteria: {
    usage_meta:
      'The value is a generic technical identifier — a software action or model name such as "crm.sync_deals" or "openai/gpt-4o" — that names no company, person, customer, place, project or private matter.',
    personal_or_content:
      'The value contains or hints at a company, brand, person, customer, email, address, project, internal code name, or any text a person wrote, or it cannot be told apart from such.',
  },
  status: 'enforced',
  lowConfidence: 0,
  state: (i) => [`Field: ${FIELD_WORDS[i.field]}`, `Value: ${i.value}`].join('\n'),
  logInput: (i) => ({ field: i.field, value: i.value }),
}

