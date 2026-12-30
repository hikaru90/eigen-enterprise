/**
 * The closed catalog of what the company's AI is used for (plan/phase-ai-usage-overview.md §1).
 * Every model call names one task; each task belongs to one product. The mapping is this table
 * (structure), never inferred from any text. Client-safe: no server imports.
 *
 * A task id is stored in activity_call_log.task: add ids freely, never rename or reuse one
 * (rows of an unknown id show as unattributed under their raw id).
 */

export const AI_PRODUCTS = {
  assistant: { label: 'Your company brain', description: 'Your company brain’s replies, the files it reads and its web searches.' },
  coworkers: { label: 'AI co-workers', description: 'The turns of the company’s AI co-workers.' },
  memory: { label: 'Memory', description: 'Capturing and enriching notes, tasks and projects.' },
  brain: { label: 'Brain', description: 'Retrieval, answers, grounding and the knowledge graph.' },
  decisions: { label: 'Decisions', description: 'Closed-set questions answered by the decision model (Clef).' },
  calls: { label: 'Calls', description: 'The brain’s answers and recaps in calls.' },
  recap: { label: 'Daily recap', description: 'Each member’s short morning summary of what happened.' },
  contacts: { label: 'Contacts', description: 'Reading contacts out of text and suggesting next steps.' },
  calendar: { label: 'Calendar', description: 'Appointment proposals from mail, events from a description.' },
  // Handover is gone (2026-12-22): kept, with its task below, for the usage rows already recorded.
  handover: { label: 'Handover', description: 'Handover sentences.' },
  repos: { label: 'Repos', description: 'Repository summaries.' },
  branding: { label: 'Branding', description: 'Brand guideline, extraction, captions and material texts.' },
  website: { label: 'Website', description: 'Page audience checks and app deploy help.' },
  seo: { label: 'SEO', description: 'Writing the changes that help a page rank for a keyword, and the exact edit of the site’s source.' },
  drive: { label: 'Drive', description: 'Archive and folder suggestions, looking at images and summarising changes between versions.' },
  contribute: { label: 'Contribute', description: 'Judging, scrubbing and summarising wishes and modules.' },
  email: { label: 'Email', description: 'Sorting arrived spam; to-dos, summaries and prepared replies for arrived mail; writing and editing marketing emails in the builder; email design from a website.' },
  speech: { label: 'Speech', description: 'Speech to text and the assistant’s voice.' },
  support: { label: 'Support', description: 'Answers in the website support chat and the search over its allowlisted knowledge.' },
  setup: { label: 'Setup', description: 'Provider connection tests and quality evaluations.' },
} as const satisfies Record<string, { label: string; description: string }>

export type AiProductId = keyof typeof AI_PRODUCTS
export const AI_PRODUCT_IDS = Object.keys(AI_PRODUCTS) as AiProductId[]

/**
 * How much a chat model may think before it writes, per task (owner, 2026-12-15: reasoning is
 * billed as output, and on DeepSeek Flash it was most of every call's output).
 * - `none`: closed-shape output (extraction, JSON, matching, routing, judging, titles, summaries
 *   of given content, compaction, proposals): the model writes straight away.
 * - `low`: agents and free writing, where a little planning helps.
 * - `model-default`: the model thinks as it does by default; only for a task that genuinely
 *   needs deep thinking, with the reason in a comment next to it.
 * The gateway sends it only to a pool model that thinks and takes an effort on the company's
 * provider (model-pool.ts `reasoningEffortOn`), and sizes max_tokens by it (chatOutputBudget).
 * Embedding and speech tasks are not chat calls: they say `none` and nothing reads it.
 */
export const AI_REASONING_LEVELS = ['none', 'low', 'model-default'] as const
export type AiReasoningLevel = (typeof AI_REASONING_LEVELS)[number]

type AiTaskDef = {
  product: AiProductId
  label: string
  /** Required: every task chooses how much its chat calls may think ({@link AiReasoningLevel}). */
  reasoning: AiReasoningLevel
  /**
   * The segment of activity_call_log.operation for this task's chat calls
   * (`llm.chat.<op>.success(…)`): the name the call had before this catalog, so the Activity
   * page and reply costs read as before. Absent: `chat`.
   */
  op?: string
}

export const AI_TASKS = {
  'assistant.turn': { product: 'assistant', label: 'Assistant replies', op: 'durable_agent', reasoning: 'low' },
  'assistant.attachment_read': { product: 'assistant', label: 'Reading attachments', op: 'assistant_attachment_read', reasoning: 'none' },
  'assistant.web_search': { product: 'assistant', label: 'Web searches', reasoning: 'none' },
  'assistant.web_image_read': { product: 'assistant', label: 'Images and PDFs on the web', reasoning: 'none' },
  'assistant.title': { product: 'assistant', label: 'Naming the conversation', reasoning: 'none' },
  'assistant.compaction': { product: 'assistant', label: 'Summarising a long conversation', reasoning: 'none' },
  'assistant.tool_search_embedding': { product: 'assistant', label: 'Finding the right tool', reasoning: 'none' },
  'assistant.skill_match': { product: 'assistant', label: 'Finding the right skill', reasoning: 'none' },

  'coworkers.turn': { product: 'coworkers', label: 'Co-worker turns', op: 'durable_agent', reasoning: 'low' },
  'coworkers.procedure_write': { product: 'coworkers', label: 'Writing down a procedure', reasoning: 'none' },
  'coworkers.procedure_match': { product: 'coworkers', label: 'Finding the right procedure', reasoning: 'none' },

  'memory.interpret_preview': { product: 'memory', label: 'Capture preview', op: 'interpret_thought_preview', reasoning: 'none' },
  'memory.interpret_preview_category_retry': { product: 'memory', label: 'Capture preview, category retry', op: 'interpret_thought_preview_category_retry', reasoning: 'none' },
  'memory.split_capture': { product: 'memory', label: 'Splitting a capture', reasoning: 'none' },
  'memory.learn_facts': { product: 'memory', label: 'Remembering what you said', reasoning: 'none' },
  'memory.enrich_thought_bundle': { product: 'memory', label: 'Enriching notes', op: 'enrich_thought_bundle', reasoning: 'none' },
  'memory.enrich_category_retry': { product: 'memory', label: 'Enriching notes, category retry', op: 'enrich_thought_bundle_category_retry', reasoning: 'none' },
  'memory.apply_thought_edit': { product: 'memory', label: 'Editing notes', op: 'apply_thought_edit', reasoning: 'none' },
  'memory.thought_category': { product: 'memory', label: 'Note categories', op: 'thought_category', reasoning: 'none' },
  'memory.ontology_evaluate': { product: 'memory', label: 'Ontology evaluation', reasoning: 'none' },
  'memory.extract_cues': { product: 'memory', label: 'Extracting cues', reasoning: 'none' },
  'memory.search_cues': { product: 'memory', label: 'Search cues', op: 'search_cues', reasoning: 'none' },
  'memory.parse_date_range': { product: 'memory', label: 'Reading date ranges', op: 'timeline_parse_date_range', reasoning: 'none' },
  'memory.temporal_extraction': { product: 'memory', label: 'Dates and deadlines', reasoning: 'none' },
  'memory.temporal_event_action': { product: 'memory', label: 'Timeline actions', op: 'apply_temporal_event_action', reasoning: 'none' },
  'memory.project_detect': { product: 'memory', label: 'Finding projects', reasoning: 'none' },
  'memory.project_identity': { product: 'memory', label: 'Matching projects', reasoning: 'none' },
  'memory.project_reconcile': { product: 'memory', label: 'Merging projects', reasoning: 'none' },
  'memory.project_review': { product: 'memory', label: 'Project review', reasoning: 'none' },
  'memory.project_timeline': { product: 'memory', label: 'Project timelines', reasoning: 'none' },
  'memory.project_order': { product: 'memory', label: 'Task order', reasoning: 'none' },
  'memory.gtd_assignment': { product: 'memory', label: 'Assigning tasks to projects', reasoning: 'none' },
  'memory.gtd_project_judge': { product: 'memory', label: 'Judging projects', reasoning: 'none' },
  'memory.capture_embedding': { product: 'memory', label: 'Note embeddings', reasoning: 'none' },
  'memory.temporal_embedding': { product: 'memory', label: 'Timeline embeddings', reasoning: 'none' },

  'brain.compose_answer': { product: 'brain', label: 'Answers from memory', op: 'compose_answer', reasoning: 'low' },
  'brain.query_intent': { product: 'brain', label: 'Question intent', op: 'query_intent_classifier', reasoning: 'none' },
  'brain.temporal_hints': { product: 'brain', label: 'Dates in questions', op: 'temporal_hint_bindings', reasoning: 'none' },
  'brain.retrieval_rerank': { product: 'brain', label: 'Ranking search results', op: 'retrieval_rerank', reasoning: 'none' },
  'brain.retrieval_embedding': { product: 'brain', label: 'Search embeddings', reasoning: 'none' },
  'brain.message_search_embedding': { product: 'brain', label: 'Message search embeddings', reasoning: 'none' },
  'brain.delete_search_query': { product: 'brain', label: 'Finding what to delete', op: 'delete_search_query', reasoning: 'none' },
  'brain.delete_target': { product: 'brain', label: 'Choosing what to delete', op: 'delete_target_resolver', reasoning: 'none' },
  'brain.community_summary': { product: 'brain', label: 'Topic summaries', op: 'community_summary_batch', reasoning: 'none' },
  'brain.grounding_next_question': { product: 'brain', label: 'Grounding questions', op: 'grounding_next_question', reasoning: 'low' },
  'brain.grounding_narrative': { product: 'brain', label: 'Grounding narrative', op: 'grounding_narrative_synthesis', reasoning: 'low' },
  'brain.grounding_seed_projects': { product: 'brain', label: 'First projects from grounding', reasoning: 'none' },
  'brain.relevance_checkin': { product: 'brain', label: 'Relevance check-in questions', op: 'relevance_checkin_next_question', reasoning: 'low' },
  'brain.entity_extraction': { product: 'brain', label: 'Graph entities', reasoning: 'none' },
  'brain.relation_extraction': { product: 'brain', label: 'Graph relations', reasoning: 'none' },
  'brain.entity_embedding': { product: 'brain', label: 'Entity embeddings', reasoning: 'none' },
  'brain.company_content_embedding': { product: 'brain', label: 'Company graph embeddings', reasoning: 'none' },
  'brain.patterns_digest': { product: 'brain', label: "What's happening digests", reasoning: 'low' },
  'brain.dashboard_greeting': { product: 'brain', label: 'Dashboard greeting lines', reasoning: 'none' },
  'brain.memory_patterns': { product: 'brain', label: 'Brain patterns', reasoning: 'none' },
  'brain.lightning_deck': { product: 'brain', label: 'Lightning questions', reasoning: 'low' },
  'brain.wiki_compile': { product: 'brain', label: 'Company wiki pages', reasoning: 'low' },
  'brain.wiki_file': { product: 'brain', label: 'Answers filed into the company wiki', reasoning: 'low' },
  'brain.wiki_embedding': { product: 'brain', label: 'Company wiki search embeddings', reasoning: 'none' },

  'decisions.judge': { product: 'decisions', label: 'Decision model calls', reasoning: 'none' },
  'decisions.date_words': { product: 'decisions', label: 'Dates from a description', reasoning: 'none' },

  'calls.brain_answer': { product: 'calls', label: 'Answers in calls', op: 'call_brain_answer', reasoning: 'low' },
  'calls.brain_recap': { product: 'calls', label: 'Call recaps', op: 'call_brain_recap', reasoning: 'low' },
  'calls.transcript_summary': { product: 'calls', label: 'Call summaries', reasoning: 'none' },

  'recap.daily': { product: 'recap', label: 'Daily recaps', reasoning: 'low' },

  'contacts.extract': { product: 'contacts', label: 'Reading contacts', op: 'contacts_extract', reasoning: 'none' },
  'contacts.next_up': { product: 'contacts', label: 'Next steps', op: 'contacts_next_up', reasoning: 'low' },

  'calendar.mail_proposal': { product: 'calendar', label: 'Appointments from mail', op: 'calendar_mail_proposal', reasoning: 'none' },
  'calendar.event_parse': { product: 'calendar', label: 'Events from a description', reasoning: 'none' },

  // No call names it any more; its recorded usage still reads (ids are never removed).
  'handover.sentence': { product: 'handover', label: 'Handover sentences', op: 'handover_sentence', reasoning: 'low' },

  'repos.summary': { product: 'repos', label: 'Repository summaries', op: 'repos_summary', reasoning: 'none' },

  'branding.extract': { product: 'branding', label: 'Brand extraction', op: 'brand_extract', reasoning: 'none' },
  'branding.extract_guide': { product: 'branding', label: 'Brand guide extraction', op: 'brand_extract_guide', reasoning: 'none' },
  'branding.social_captions': { product: 'branding', label: 'Social captions', op: 'brand_social_captions', reasoning: 'low' },
  'branding.guide_review': { product: 'branding', label: 'Checking the brand guideline', reasoning: 'none' },
  'branding.guide_suggest': { product: 'branding', label: 'Suggestions for the brand guideline', reasoning: 'low' },
  'branding.persona_draft': { product: 'branding', label: 'Draft of a brand persona', reasoning: 'low' },
  'branding.material_texts': { product: 'branding', label: 'Material texts', op: 'brand_material_texts', reasoning: 'low' },

  'website.page_audience': { product: 'website', label: 'Page audience check', op: 'website_page_audience', reasoning: 'none' },
  'website.app_suggest': { product: 'website', label: 'App setup suggestions', op: 'website_app_suggest', reasoning: 'none' },
  // model-default: finding why a deploy failed from its build and runtime logs is multi-step
  // causal reasoning, and it runs once per failed deploy (rare), so thinking costs little.
  'website.app_diagnose': { product: 'website', label: 'Deploy diagnosis', op: 'app_deploy_diagnose', reasoning: 'model-default' },

  'seo.keyword_plan': { product: 'seo', label: 'Keyword plans', reasoning: 'low' },
  'seo.site_edit': { product: 'seo', label: 'Site changes for a keyword', reasoning: 'low' },

  'drive.archive_suggest': { product: 'drive', label: 'Archive suggestions', op: 'drive_archive_suggest', reasoning: 'none' },
  'drive.image_read': { product: 'drive', label: 'Looking at images and PDFs', reasoning: 'none' },
  'drive.folder_suggest': { product: 'drive', label: 'Folder suggestions for loose files', reasoning: 'none' },
  'drive.revision_summary': { product: 'drive', label: 'Summarising what changed between versions', reasoning: 'none' },


  'contribute.judge': { product: 'contribute', label: 'Judging wishes', op: 'contribute_judge', reasoning: 'none' },
  'contribute.scrub': { product: 'contribute', label: 'Removing private details', op: 'contribute_scrub', reasoning: 'none' },
  // The module hub left the release (2026-12-22): no call names it any more; its recorded usage still reads (ids are never removed).
  'contribute.module_summary': { product: 'contribute', label: 'Module summaries', op: 'module_hub_summary', reasoning: 'none' },

  'email.mail_triage': { product: 'email', label: 'To-dos and summaries of arrived mail', reasoning: 'none' },
  'email.mail_spam': { product: 'email', label: 'Sorting arrived spam', reasoning: 'none' },
  'email.mail_reply': { product: 'email', label: 'Prepared replies', reasoning: 'low' },
  'email.owl_compose_plan': { product: 'email', label: 'Picking the sections of a composed marketing email', reasoning: 'none' },
  'email.owl_compose': { product: 'email', label: 'Writing a composed marketing email', reasoning: 'low' },
  'email.owl_copy': { product: 'email', label: 'Writing the copy of a marketing email', reasoning: 'low' },
  'email.owl_edit': { product: 'email', label: 'Editing a marketing email by instruction', reasoning: 'low' },
  'email.design_pick': { product: 'email', label: 'Picking email design values from a website', reasoning: 'none' },
  'email.design_notes': { product: 'email', label: 'Writing email design notes from a website', reasoning: 'low' },

  'speech.stt': { product: 'speech', label: 'Speech to text', reasoning: 'none' },
  'speech.tts': { product: 'speech', label: 'Text to speech', reasoning: 'none' },
  'speech.voice_message_summary': { product: 'speech', label: 'Voice message summaries', reasoning: 'none' },
  'speech.stt_judge': { product: 'speech', label: 'Transcript check', op: 'stt_judge', reasoning: 'none' },
  'support.answer': { product: 'support', label: 'Support chat answers', reasoning: 'low' },
  'support.knowledge': { product: 'support', label: 'Support knowledge embeddings', reasoning: 'none' },

  'setup.provider_test': { product: 'setup', label: 'Provider connection tests', reasoning: 'none' },
  'setup.eval': { product: 'setup', label: 'Quality evaluations', reasoning: 'none' },
} as const satisfies Record<string, AiTaskDef>

export type AiTaskId = keyof typeof AI_TASKS
export const AI_TASK_IDS = Object.keys(AI_TASKS) as AiTaskId[]

export function isAiTaskId(value: string): value is AiTaskId {
  return Object.hasOwn(AI_TASKS, value)
}

/** The segment of activity_call_log.operation a chat call of this task writes. */
export function aiTaskOperation(task: AiTaskId): string {
  const def: AiTaskDef = AI_TASKS[task]
  return def.op ?? 'chat'
}

/** How much this task's chat calls may think (the gateway's reasoning effort and max_tokens). */
export function aiTaskReasoning(task: AiTaskId): AiReasoningLevel {
  const def: AiTaskDef = AI_TASKS[task]
  return def.reasoning
}
