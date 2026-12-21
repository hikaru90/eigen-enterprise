import type { ModuleManifest } from '$lib/kernel/modules'

/** Tool names owned by the memory module (single source of truth for the manifest). */
export const MEMORY_TOOL_NAMES = [
  'memory.capture_thought',
  'memory.retrieve_thoughts',
  'memory.list_projects',
  'memory.get_project_timeline',
  'memory.list_text_files',
  'memory.get_text_file',
  'memory.search_text_files',
  'memory.create_text_file',
  'memory.update_text_file',
  'memory.set_project_visibility',
  'memory.set_text_file_visibility',
] as const

/** Memory is a system module (always on): see SYSTEM_MODULE_IDS. */
export const MEMORY_MODULE_ID = 'memory'

/** Thoughts, entities, the graph, notes-on-thoughts and connected agents (thought-tools.ts). */
export const THOUGHT_TOOL_NAMES = [
  'memory.edit_thought',
  'memory.set_thought_status',
  'memory.delete_thought',
  'memory.delete_archived_thoughts',
  'memory.retry_enrichment',
  'memory.relink_thought',
  'memory.answer_check_in',
  'memory.assign_thought_project',
  'memory.get_thought',
  'memory.list_thoughts',
  'memory.list_thought_categories',
  'memory.set_thought_category',
  'memory.list_archived_thoughts',
  'memory.list_thought_notes',
  'memory.link_text_file',
  'memory.unlink_text_file',
  'memory.delete_text_file',
  'memory.get_entity',
  'memory.update_entity',
  'memory.delete_entity',
  'memory.sync_entity',
  'memory.clean_up_graph',
  'memory.list_connected_agents',
  'memory.list_agent_projects',
  'memory.assign_thought_to_agent',
  'memory.bind_agent_project',
  'memory.unbind_agent_project',
] as const

/** Memory › What the brain took in (intake-tools.ts): counts per source and period, newest items. */
export const INTAKE_TOOL_NAMES = ['memory.intake'] as const
export const ROUTE_TOOL_NAMES = ['memory.route_input'] as const

/** Brain patterns + lightning questions (brain-moment-tools.ts, ported from eigenMesh). */
export const BRAIN_MOMENT_TOOL_NAMES = ['memory.patterns', 'memory.lightning_next', 'memory.lightning_answer'] as const

/** The person's own Memory › Tasks (own-task-tools.ts): list, add, change, complete, delete. */
export const OWN_TASK_TOOL_NAMES = [
  'memory.list_tasks',
  'memory.create_task',
  'memory.update_task',
  'memory.complete_task',
  'memory.delete_task',
] as const

/** Tasks assigned between members (task-tools.ts): the `tasks` namespace belongs to Memory. */
export const TASK_TOOL_NAMES = [
  'tasks.assignees',
  'tasks.assign',
  'tasks.list',
  'tasks.complete',
  'tasks.comment',
  'tasks.closures',
  'tasks.applaud',
  'tasks.unapplaud',
  'tasks.set_project',
] as const

/** A person's own recurring reminders (reminder-tools.ts): the `reminders` namespace belongs to Memory. */
export const REMINDER_TOOL_NAMES = [
  'reminders.create',
  'reminders.list',
  'reminders.update',
  'reminders.pause',
  'reminders.resume',
  'reminders.delete',
  'reminders.complete',
  'reminders.snooze',
] as const

/** Team questions to colleagues (question-tools.ts): the `questions` namespace belongs to Memory. */
export const QUESTION_TOOL_NAMES = [
  'questions.ask',
  'questions.list',
  'questions.get',
  'questions.answer',
  'questions.edit_answer',
  'questions.close',
  'questions.tags',
  'questions.delete',
] as const

/** Handover pages (handover-tools.ts, plan/handover.md): the `handover` namespace belongs to Memory. */
export const HANDOVER_TOOL_NAMES = [
  'handover.create',
  'handover.list',
  'handover.get',
  'handover.add_entry',
  'handover.update_entry',
  'handover.remove_entry',
  'handover.delete',
  'handover.assign_entry',
  'handover.draft_entry',
] as const

/** The brain intake's admin tools (brain-intake-tools.ts, plan/phase-brain-wiki.md W1): Memory owns the `brain` namespace. */
export const BRAIN_INTAKE_TOOL_NAMES = ['brain.intake_backfill', 'brain.intake_status', 'brain.intake_failures', 'brain.intake_retry', 'brain.graph_rebuild'] as const

/** The company brain at a glance (brain-overview-tools.ts, owner 2026-12-04): the Overview page's reads. */
export const BRAIN_OVERVIEW_TOOL_NAMES = ['brain.overview', 'brain.graph_map', 'brain.embedding_map'] as const

/** The company wiki's tools (brain-wiki-tools.ts, plan/phase-brain-wiki.md W3): member reads, admin rebuild + schema. */
export const BRAIN_WIKI_TOOL_NAMES = [
  'brain.wiki_index',
  'brain.wiki_read',
  'brain.wiki_log',
  'brain.wiki_history',
  'brain.wiki_correct',
  'brain.wiki_revert',
  'brain.wiki_search',
  'brain.wiki_file_answer',
  'brain.wiki_rebuild',
  'brain.wiki_schema_get',
  'brain.wiki_schema_set',
] as const
/** The company graph's tools (brain-graph-tools.ts, plan/phase-brain-wiki.md W2). */
export const BRAIN_GRAPH_TOOL_NAMES = ['brain.search', 'brain.entity_list', 'brain.entity_get', 'brain.entity_by_identifier', 'brain.entity_identifier_add', 'brain.entity_identifier_remove', 'brain.entity_merge', 'brain.entity_alias_remove', 'brain.dedupe_status', 'brain.dedupe_suggestions', 'brain.dedupe_decide'] as const

/** Everything assigned to me in one list — Projects › Tasks (my-work-tools.ts, wish b3333130). */
export const MY_WORK_TOOL_NAMES = ['memory.my_work'] as const
/** The Projects page's reads (team-tools.ts, plan/phase-projects-gtd.md). */
export const TEAM_TOOL_NAMES = ['memory.team_overview', 'memory.company_projects', 'memory.set_projects_board_order'] as const

/** Projects, scheduled tasks, timeline items, assigned-task "seen" (project-schedule-tools.ts). */
export const PROJECT_SCHEDULE_TOOL_NAMES = [
  'memory.create_project',
  'memory.rename_project',
  'memory.set_project_deadline',
  'memory.set_project_milestone',
  'memory.dismiss_project',
  'memory.order_project_task',
  'memory.set_project_focus',
  'memory.set_project_status',
  'memory.apply_project_review',
  'memory.list_scheduled_tasks',
  'memory.pause_scheduled_task',
  'memory.resume_scheduled_task',
  'memory.run_scheduled_task',
  'memory.stop_scheduled_task',
  'memory.retry_scheduled_task_step',
  'memory.reschedule_timeline_item',
  'memory.snooze_timeline_item',
  'memory.set_timeline_item_status',
  'tasks.mark_seen',
] as const

export const memoryManifest: ModuleManifest = {
  id: MEMORY_MODULE_ID,
  name: 'Memory',
  version: '0.1.0',
  description:
    'Thought capture, hybrid retrieval, and GTD project/text-note tools over the eigen memory system.',
  toolNamespaces: [MEMORY_MODULE_ID, 'tasks', 'reminders', 'questions', 'handover', 'brain'],
  tools: [...MEMORY_TOOL_NAMES, ...THOUGHT_TOOL_NAMES, ...INTAKE_TOOL_NAMES, ...ROUTE_TOOL_NAMES, ...BRAIN_MOMENT_TOOL_NAMES, ...OWN_TASK_TOOL_NAMES, ...TASK_TOOL_NAMES, ...REMINDER_TOOL_NAMES, ...QUESTION_TOOL_NAMES, ...PROJECT_SCHEDULE_TOOL_NAMES, ...HANDOVER_TOOL_NAMES, ...MY_WORK_TOOL_NAMES, ...TEAM_TOOL_NAMES, ...BRAIN_INTAKE_TOOL_NAMES, ...BRAIN_GRAPH_TOOL_NAMES, ...BRAIN_WIKI_TOOL_NAMES, ...BRAIN_OVERVIEW_TOOL_NAMES],
  permissions: { roles: ['admin', 'agent'] },
  // Company-visible documents and projects reach the company brain (brain-report.ts); a member's
  // correction of the company wiki (brain.wiki_correct, W5) is reported as kind `correction`.
  brain: { kinds: ['document', 'project', 'correction'] },
}
