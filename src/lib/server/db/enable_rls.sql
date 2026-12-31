-- Eigen: tenant RLS (user_id). Apply with `npm run db:rls` after `DATABASE_URL` is set.
-- App requests set GUC on the pooled connection: set_config('app.current_user_id', <id>, false) — see src/hooks.server.ts.
--
-- Intentional exceptions (no tenant policy, by design):
--   user              — Better Auth identity; SELECT-only policy below, writes via the superuser auth pool.
--   consolidation_run — global nightly ledger across users (operator cron context).
--   eval_qa           — shared operator eval catalog (no user_id column).
-- Everything else holding tenant data must have ENABLE + FORCE + a user_id policy here.

-- The `user` table is managed by better-auth and may have RLS enabled.
-- Add a permissive SELECT policy so the app role can read users for FK checks.
ALTER TABLE "user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_read_all ON "user";
CREATE POLICY user_read_all ON "user"
  FOR SELECT
  USING (true);

ALTER TABLE thought ENABLE ROW LEVEL SECURITY;
ALTER TABLE thought FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS thought_isolation ON thought;
CREATE POLICY thought_isolation ON thought
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE capture_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE capture_session FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS capture_session_isolation ON capture_session;
CREATE POLICY capture_session_isolation ON capture_session
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE thought_relation ENABLE ROW LEVEL SECURITY;
ALTER TABLE thought_relation FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS thought_relation_isolation ON thought_relation;
CREATE POLICY thought_relation_isolation ON thought_relation
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE activity_call_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_call_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS activity_call_log_isolation ON activity_call_log;
CREATE POLICY activity_call_log_isolation ON activity_call_log
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE user_preference ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_preference FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_preference_isolation ON user_preference;
CREATE POLICY user_preference_isolation ON user_preference
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE heartbeat_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE heartbeat_run FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS heartbeat_run_isolation ON heartbeat_run;
CREATE POLICY heartbeat_run_isolation ON heartbeat_run
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE user_scheduled_task ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_scheduled_task FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_scheduled_task_isolation ON user_scheduled_task;
CREATE POLICY user_scheduled_task_isolation ON user_scheduled_task
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE user_job_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_job_queue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_job_queue_isolation ON user_job_queue;
CREATE POLICY user_job_queue_isolation ON user_job_queue
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE connected_agent ENABLE ROW LEVEL SECURITY;
ALTER TABLE connected_agent FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS connected_agent_isolation ON connected_agent;
CREATE POLICY connected_agent_isolation ON connected_agent
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE agent_task_assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_task_assignment FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agent_task_assignment_isolation ON agent_task_assignment;
CREATE POLICY agent_task_assignment_isolation ON agent_task_assignment
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE webhook_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_delivery FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS webhook_delivery_isolation ON webhook_delivery;
CREATE POLICY webhook_delivery_isolation ON webhook_delivery
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE user_ontology ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_ontology FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_ontology_isolation ON user_ontology;
CREATE POLICY user_ontology_isolation ON user_ontology
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE user_grounding_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_grounding_profile FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_grounding_profile_isolation ON user_grounding_profile;
CREATE POLICY user_grounding_profile_isolation ON user_grounding_profile
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE ontology_entity_kind ENABLE ROW LEVEL SECURITY;
ALTER TABLE ontology_entity_kind FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ontology_entity_kind_isolation ON ontology_entity_kind;
CREATE POLICY ontology_entity_kind_isolation ON ontology_entity_kind
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE ontology_relation_kind ENABLE ROW LEVEL SECURITY;
ALTER TABLE ontology_relation_kind FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ontology_relation_kind_isolation ON ontology_relation_kind;
CREATE POLICY ontology_relation_kind_isolation ON ontology_relation_kind
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE canonical_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE canonical_entity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS canonical_entity_isolation ON canonical_entity;
CREATE POLICY canonical_entity_isolation ON canonical_entity
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE entity_alias ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_alias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS entity_alias_isolation ON entity_alias;
CREATE POLICY entity_alias_isolation ON entity_alias
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE entity_resolution_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_resolution_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS entity_resolution_log_isolation ON entity_resolution_log;
CREATE POLICY entity_resolution_log_isolation ON entity_resolution_log
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE retrieval_quality_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE retrieval_quality_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retrieval_quality_event_isolation ON retrieval_quality_event;
CREATE POLICY retrieval_quality_event_isolation ON retrieval_quality_event
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE chat_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_session FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chat_session_isolation ON chat_session;
CREATE POLICY chat_session_isolation ON chat_session
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE chat_message ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_message FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chat_message_isolation ON chat_message;
CREATE POLICY chat_message_isolation ON chat_message
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE llm_active_provider ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_active_provider FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS llm_active_provider_isolation ON llm_active_provider;
CREATE POLICY llm_active_provider_isolation ON llm_active_provider
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE llm_provider_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_provider_config FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS llm_provider_config_isolation ON llm_provider_config;
CREATE POLICY llm_provider_config_isolation ON llm_provider_config
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE tenant_data_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_data_key FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_data_key_isolation ON tenant_data_key;
CREATE POLICY tenant_data_key_isolation ON tenant_data_key
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE eval_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE eval_run FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS eval_run_isolation ON eval_run;
CREATE POLICY eval_run_isolation ON eval_run
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE eval_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE eval_entry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS eval_entry_isolation ON eval_entry;
CREATE POLICY eval_entry_isolation ON eval_entry
  FOR ALL
  USING (
    run_id IN (
      SELECT id FROM eval_run
      WHERE user_id = current_setting('app.current_user_id', true)
    )
  )
  WITH CHECK (
    run_id IN (
      SELECT id FROM eval_run
      WHERE user_id = current_setting('app.current_user_id', true)
    )
  );

ALTER TABLE eval_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE eval_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS eval_event_isolation ON eval_event;
CREATE POLICY eval_event_isolation ON eval_event
  FOR ALL
  USING (
    run_id IN (
      SELECT id FROM eval_run
      WHERE user_id = current_setting('app.current_user_id', true)
    )
  )
  WITH CHECK (
    run_id IN (
      SELECT id FROM eval_run
      WHERE user_id = current_setting('app.current_user_id', true)
    )
  );

ALTER TABLE temporal_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE temporal_event FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS temporal_event_isolation ON temporal_event;
CREATE POLICY temporal_event_isolation ON temporal_event
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE graph_sync_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE graph_sync_job FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS graph_sync_job_isolation ON graph_sync_job;
CREATE POLICY graph_sync_job_isolation ON graph_sync_job
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE event_reminder_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_reminder_schedule FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS event_reminder_schedule_isolation ON event_reminder_schedule;
CREATE POLICY event_reminder_schedule_isolation ON event_reminder_schedule
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE push_subscription ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscription FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS push_subscription_isolation ON push_subscription;
CREATE POLICY push_subscription_isolation ON push_subscription
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE eval_thought_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE eval_thought_map FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS eval_thought_map_isolation ON eval_thought_map;
CREATE POLICY eval_thought_map_isolation ON eval_thought_map
  FOR ALL
  USING (
    run_id IN (
      SELECT id FROM eval_run
      WHERE user_id = current_setting('app.current_user_id', true)
    )
  )
  WITH CHECK (
    run_id IN (
      SELECT id FROM eval_run
      WHERE user_id = current_setting('app.current_user_id', true)
    )
  );

ALTER TABLE user_wallet ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_wallet FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_wallet_isolation ON user_wallet;
CREATE POLICY user_wallet_isolation ON user_wallet
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE wallet_ledger_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_ledger_entry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wallet_ledger_entry_isolation ON wallet_ledger_entry;
CREATE POLICY wallet_ledger_entry_isolation ON wallet_ledger_entry
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE payment_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_order FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_order_isolation ON payment_order;
CREATE POLICY payment_order_isolation ON payment_order
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE user_api_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_api_key FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_api_key_isolation ON user_api_key;
CREATE POLICY user_api_key_isolation ON user_api_key
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE graph_community ENABLE ROW LEVEL SECURITY;
ALTER TABLE graph_community FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS graph_community_isolation ON graph_community;
CREATE POLICY graph_community_isolation ON graph_community
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE community_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_member FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS community_member_isolation ON community_member;
CREATE POLICY community_member_isolation ON community_member
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE community_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_summary FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS community_summary_isolation ON community_summary;
CREATE POLICY community_summary_isolation ON community_summary
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE ontology_proposal ENABLE ROW LEVEL SECURITY;
ALTER TABLE ontology_proposal FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ontology_proposal_isolation ON ontology_proposal;
CREATE POLICY ontology_proposal_isolation ON ontology_proposal
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE text_file ENABLE ROW LEVEL SECURITY;
ALTER TABLE text_file FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS text_file_isolation ON text_file;
CREATE POLICY text_file_isolation ON text_file
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE thought_text_file ENABLE ROW LEVEL SECURITY;
ALTER TABLE thought_text_file FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS thought_text_file_isolation ON thought_text_file;
CREATE POLICY thought_text_file_isolation ON thought_text_file
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE thought_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE thought_entity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS thought_entity_isolation ON thought_entity;
-- A link is written by the owner of both the thought and the entity (0164).
CREATE POLICY thought_entity_isolation ON thought_entity
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (
    user_id = current_setting('app.current_user_id', true)
    AND EXISTS (
      SELECT 1 FROM canonical_entity ce
      WHERE ce.id = thought_entity.entity_id AND ce.user_id = thought_entity.user_id
    )
  );

ALTER TABLE thought_neighbor ENABLE ROW LEVEL SECURITY;
ALTER TABLE thought_neighbor FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS thought_neighbor_isolation ON thought_neighbor;
CREATE POLICY thought_neighbor_isolation ON thought_neighbor
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

-- A person's own recurring reminders (migration 0163).
ALTER TABLE reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reminders_isolation ON reminders;
CREATE POLICY reminders_isolation ON reminders
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

-- The assistant's scheduled follow-ups (migration 0217, wish 8ec921d9).
ALTER TABLE assistant_follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_follow_ups FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_follow_ups_isolation ON assistant_follow_ups;
CREATE POLICY assistant_follow_ups_isolation ON assistant_follow_ups
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE entity_top_thoughts ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_top_thoughts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS entity_top_thoughts_isolation ON entity_top_thoughts;
CREATE POLICY entity_top_thoughts_isolation ON entity_top_thoughts
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE community_bundle ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_bundle FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS community_bundle_isolation ON community_bundle;
CREATE POLICY community_bundle_isolation ON community_bundle
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE agent_project_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_project_binding FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agent_project_binding_isolation ON agent_project_binding;
CREATE POLICY agent_project_binding_isolation ON agent_project_binding
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE feedback FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS feedback_isolation ON feedback;
CREATE POLICY feedback_isolation ON feedback
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

-- Bearer API key auth runs before app.current_user_id is set; resolve via SECURITY DEFINER.
DROP FUNCTION IF EXISTS resolve_user_api_key(text);

CREATE OR REPLACE FUNCTION resolve_user_api_key(p_key_hash text)
RETURNS TABLE(id uuid, user_id text, key_name text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT uak.id, uak.user_id, uak.name AS key_name
  FROM user_api_key uak
  WHERE uak.key_hash = p_key_hash AND uak.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION touch_user_api_key(p_key_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE user_api_key
  SET last_used_at = now()
  WHERE id = p_key_id AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION resolve_agent_callback_token(p_token_hash text)
RETURNS TABLE(id uuid, user_id text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT ca.id, ca.user_id
  FROM connected_agent ca
  WHERE ca.callback_token_hash = p_token_hash AND ca.enabled = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION resolve_user_api_key(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION touch_user_api_key(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION resolve_agent_callback_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_user_api_key(text) TO eigen_app;
GRANT EXECUTE ON FUNCTION touch_user_api_key(uuid) TO eigen_app;
GRANT EXECUTE ON FUNCTION resolve_agent_callback_token(text) TO eigen_app;

-- ─── Shared Memory (drizzle/0164_memory_sharing.sql; keep identical) ─────────
-- Projects and notes marked 'company' are readable by every signed-in member;
-- tasks follow their project. The owner policies above keep writes owner-only.
-- Private (visibility 'private') has no admin or owner override.

ALTER TABLE company_data_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_data_key FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_data_key_read ON company_data_key;
CREATE POLICY company_data_key_read ON company_data_key
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
DROP POLICY IF EXISTS company_data_key_create ON company_data_key;
CREATE POLICY company_data_key_create ON company_data_key
  FOR INSERT
  WITH CHECK (coalesce(current_setting('app.current_user_id', true), '') <> '');

DROP POLICY IF EXISTS canonical_entity_shared_read ON canonical_entity;
CREATE POLICY canonical_entity_shared_read ON canonical_entity
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND visibility = 'company'
    AND project_status IS NOT NULL
    AND project_status <> 'dismissed'
  );

DROP POLICY IF EXISTS thought_entity_shared_read ON thought_entity;
CREATE POLICY thought_entity_shared_read ON thought_entity
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND EXISTS (
      SELECT 1 FROM canonical_entity ce
      WHERE ce.id = thought_entity.entity_id
        AND ce.user_id = thought_entity.user_id
        AND ce.visibility = 'company'
        AND ce.project_status IS NOT NULL
        AND ce.project_status <> 'dismissed'
    )
  );

DROP POLICY IF EXISTS thought_shared_read ON thought;
CREATE POLICY thought_shared_read ON thought
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND category = 'task'
    AND EXISTS (
      SELECT 1 FROM thought_entity te
      JOIN canonical_entity ce ON ce.id = te.entity_id
      WHERE te.thought_id = thought.id
        AND te.user_id = thought.user_id
        AND ce.user_id = thought.user_id
        AND ce.visibility = 'company'
        AND ce.project_status IS NOT NULL
        AND ce.project_status <> 'dismissed'
    )
  );

DROP POLICY IF EXISTS temporal_event_shared_read ON temporal_event;
CREATE POLICY temporal_event_shared_read ON temporal_event
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND thought_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM thought t
      WHERE t.id = temporal_event.thought_id AND t.user_id = temporal_event.user_id
    )
  );

ALTER TABLE project_task_sequence ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_task_sequence FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_task_sequence_isolation ON project_task_sequence;
CREATE POLICY project_task_sequence_isolation ON project_task_sequence
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (
    user_id = current_setting('app.current_user_id', true)
    AND EXISTS (
      SELECT 1 FROM canonical_entity ce
      WHERE ce.id = project_task_sequence.project_entity_id AND ce.user_id = project_task_sequence.user_id
    )
  );
DROP POLICY IF EXISTS project_task_sequence_shared_read ON project_task_sequence;
CREATE POLICY project_task_sequence_shared_read ON project_task_sequence
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND EXISTS (
      SELECT 1 FROM canonical_entity ce
      WHERE ce.id = project_task_sequence.project_entity_id
        AND ce.user_id = project_task_sequence.user_id
        AND ce.visibility = 'company'
        AND ce.project_status IS NOT NULL
        AND ce.project_status <> 'dismissed'
    )
  );

ALTER TABLE project_milestone ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_milestone FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_milestone_isolation ON project_milestone;
CREATE POLICY project_milestone_isolation ON project_milestone
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (
    user_id = current_setting('app.current_user_id', true)
    AND EXISTS (
      SELECT 1 FROM canonical_entity ce
      WHERE ce.id = project_milestone.project_entity_id AND ce.user_id = project_milestone.user_id
    )
  );
DROP POLICY IF EXISTS project_milestone_shared_read ON project_milestone;
CREATE POLICY project_milestone_shared_read ON project_milestone
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND EXISTS (
      SELECT 1 FROM canonical_entity ce
      WHERE ce.id = project_milestone.project_entity_id
        AND ce.user_id = project_milestone.user_id
        AND ce.visibility = 'company'
        AND ce.project_status IS NOT NULL
        AND ce.project_status <> 'dismissed'
    )
  );

DROP POLICY IF EXISTS text_file_shared_read ON text_file;
CREATE POLICY text_file_shared_read ON text_file
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND visibility = 'company'
  );

-- ─── Memory documents in Drive (drizzle/0191_memory_documents_in_drive.sql; keep identical) ──
ALTER TABLE memory_document ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_document FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS memory_document_isolation ON memory_document;
CREATE POLICY memory_document_isolation ON memory_document
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

DROP POLICY IF EXISTS memory_document_shared_read ON memory_document;
CREATE POLICY memory_document_shared_read ON memory_document
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND visibility = 'company'
  );

ALTER TABLE thought_memory_document ENABLE ROW LEVEL SECURITY;
ALTER TABLE thought_memory_document FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS thought_memory_document_isolation ON thought_memory_document;
CREATE POLICY thought_memory_document_isolation ON thought_memory_document
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

-- ─── AI co-workers' thoughts (drizzle/0171_coworker_thoughts.sql; keep identical) ──
-- A co-worker's thoughts are readable by every signed-in member (it works out loud);
-- writes stay owner-only through thought_isolation. A person's thoughts are untouched.
DROP POLICY IF EXISTS thought_coworker_read ON thought;
CREATE POLICY thought_coworker_read ON thought
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = thought.user_id AND u.kind = 'coworker')
  );

-- Answers to team questions (drizzle/0203): readable by whoever reads the question.
DROP POLICY IF EXISTS thought_team_question_read ON thought;
CREATE POLICY thought_team_question_read ON thought
  FOR SELECT
  USING (
    thought.team_question_id IS NOT NULL
    AND coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND EXISTS (
      SELECT 1 FROM team_questions q
      WHERE q.id = thought.team_question_id
        AND (
          q.author_id = current_setting('app.current_user_id', true)
          OR q.audience_kind = 'company'
          OR current_setting('app.current_user_id', true) = ANY (q.audience_user_ids)
          OR EXISTS (
            SELECT 1 FROM member_group_member gm
            WHERE gm.user_id = current_setting('app.current_user_id', true)
              AND gm.group_id = ANY (q.audience_group_ids)
          )
        )
    )
  );

-- A person's brain patterns (migration 0222) and lightning questions (migration 0223).
ALTER TABLE brain_pattern_digest ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_pattern_digest FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_pattern_digest_isolation ON brain_pattern_digest;
CREATE POLICY brain_pattern_digest_isolation ON brain_pattern_digest
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

ALTER TABLE lightning_card ENABLE ROW LEVEL SECURITY;
ALTER TABLE lightning_card FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lightning_card_isolation ON lightning_card;
CREATE POLICY lightning_card_isolation ON lightning_card
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));

-- The brain's intake (drizzle/0228_brain_intake.sql; keep identical): a member reads an item only
-- when its audience admits them; only the kernel's intake (admin pool) writes; the consumer queues
-- are the compilers' alone.
ALTER TABLE brain_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_item FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_item_audience_read ON brain_item;
CREATE POLICY brain_item_audience_read ON brain_item
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND (
      audience->>'kind' = 'company'
      OR owner_user_id = current_setting('app.current_user_id', true)
      OR (audience->>'kind' = 'members' AND (audience->'userIds') ? current_setting('app.current_user_id', true))
    )
  );

ALTER TABLE brain_item_consumer_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_item_consumer_state FORCE ROW LEVEL SECURITY;
-- Each compiler pass (drizzle/0239_brain_intake_throughput.sql): the kernel's alone (admin pool).
ALTER TABLE brain_intake_pass ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_intake_pass FORCE ROW LEVEL SECURITY;

-- The company graph (drizzle/0229_company_graph.sql; keep identical): entities and aliases are
-- readable by every signed-in member; content, mentions and activity only through their access
-- keys (u:<user id>, '*'); the resolution log is the compiler's alone. Only the compiler writes.
ALTER TABLE brain_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_entity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_entity_member_read ON brain_entity;
CREATE POLICY brain_entity_member_read ON brain_entity
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');

ALTER TABLE brain_entity_alias ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_entity_alias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_entity_alias_member_read ON brain_entity_alias;
CREATE POLICY brain_entity_alias_member_read ON brain_entity_alias
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');

ALTER TABLE brain_entity_identifier ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_entity_identifier FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_entity_identifier_member_read ON brain_entity_identifier;
CREATE POLICY brain_entity_identifier_member_read ON brain_entity_identifier
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');

ALTER TABLE brain_resolution_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_resolution_log FORCE ROW LEVEL SECURITY;

ALTER TABLE brain_dedupe_pair ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_dedupe_pair FORCE ROW LEVEL SECURITY;

ALTER TABLE brain_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_content FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_content_access_read ON brain_content;
CREATE POLICY brain_content_access_read ON brain_content
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND access_keys && ARRAY['u:' || current_setting('app.current_user_id', true), '*']
  );

ALTER TABLE brain_content_entity ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_content_entity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_content_entity_access_read ON brain_content_entity;
CREATE POLICY brain_content_entity_access_read ON brain_content_entity
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND access_keys && ARRAY['u:' || current_setting('app.current_user_id', true), '*']
  );

ALTER TABLE brain_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_activity FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_activity_access_read ON brain_activity;
CREATE POLICY brain_activity_access_read ON brain_activity
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND access_keys && ARRAY['u:' || current_setting('app.current_user_id', true), '*']
  );

-- The company wiki (drizzle/0230_company_wiki.sql; keep identical): every signed-in member reads;
-- only the compiler and the admin tools write (admin pool).
ALTER TABLE brain_wiki_page ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_page FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_page_member_read ON brain_wiki_page;
CREATE POLICY brain_wiki_page_member_read ON brain_wiki_page FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
ALTER TABLE brain_wiki_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_revision FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_revision_member_read ON brain_wiki_revision;
CREATE POLICY brain_wiki_revision_member_read ON brain_wiki_revision FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
ALTER TABLE brain_wiki_citation ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_citation FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_citation_member_read ON brain_wiki_citation;
CREATE POLICY brain_wiki_citation_member_read ON brain_wiki_citation FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
ALTER TABLE brain_wiki_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_log_member_read ON brain_wiki_log;
CREATE POLICY brain_wiki_log_member_read ON brain_wiki_log FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
ALTER TABLE brain_wiki_schema ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_schema FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_schema_member_read ON brain_wiki_schema;
CREATE POLICY brain_wiki_schema_member_read ON brain_wiki_schema FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
ALTER TABLE brain_wiki_page_embedding ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_page_embedding FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_page_embedding_member_read ON brain_wiki_page_embedding;
CREATE POLICY brain_wiki_page_embedding_member_read ON brain_wiki_page_embedding FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');

-- The company wiki's aliases and lint marks (drizzle/0232_wiki_lint.sql; keep identical).
ALTER TABLE brain_wiki_alias ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_alias FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brain_wiki_alias_member_read ON brain_wiki_alias;
CREATE POLICY brain_wiki_alias_member_read ON brain_wiki_alias FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
ALTER TABLE brain_wiki_lint_mark ENABLE ROW LEVEL SECURITY;
ALTER TABLE brain_wiki_lint_mark FORCE ROW LEVEL SECURITY;

-- The tool search's vectors (drizzle/0303_tool_vector.sql; keep identical): the admin connection only.
ALTER TABLE tool_vector ENABLE ROW LEVEL SECURITY;
ALTER TABLE tool_vector FORCE ROW LEVEL SECURITY;

-- Kept secrets (drizzle/0313_secret_vault.sql, 0315_secret_vault_accounts.sql; keep identical): their owner and the
-- company's owner and admins everything, a person one is shared with reads, anyone else nothing.
ALTER TABLE secret_vault ENABLE ROW LEVEL SECURITY;
ALTER TABLE secret_vault FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS secret_vault_isolation ON secret_vault;
DROP POLICY IF EXISTS secret_vault_read ON secret_vault;
CREATE POLICY secret_vault_read ON secret_vault
  FOR SELECT
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR current_setting('app.current_user_id', true) = ANY (shared_with)
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
DROP POLICY IF EXISTS secret_vault_keep ON secret_vault;
CREATE POLICY secret_vault_keep ON secret_vault
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
DROP POLICY IF EXISTS secret_vault_change ON secret_vault;
CREATE POLICY secret_vault_change ON secret_vault
  FOR UPDATE
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
DROP POLICY IF EXISTS secret_vault_delete ON secret_vault;
CREATE POLICY secret_vault_delete ON secret_vault
  FOR DELETE
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );

-- Skills (drizzle/0316_skills.sql; keep identical): their author's own; one suggested to the company also for the
-- owner and admins; the company's for everyone to use and for the owner and admins to change.
ALTER TABLE skill ENABLE ROW LEVEL SECURITY;
ALTER TABLE skill FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS skill_read ON skill;
CREATE POLICY skill_read ON skill
  FOR SELECT
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR (audience = 'company' AND coalesce(current_setting('app.current_user_id', true), '') <> '')
    OR (audience = 'proposed' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
  );
DROP POLICY IF EXISTS skill_add ON skill;
CREATE POLICY skill_add ON skill
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true) AND audience = 'private');
DROP POLICY IF EXISTS skill_change ON skill;
CREATE POLICY skill_change ON skill
  FOR UPDATE
  USING (
    (user_id = current_setting('app.current_user_id', true) AND audience <> 'company')
    OR (audience <> 'private' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
  )
  WITH CHECK (
    (user_id = current_setting('app.current_user_id', true) AND audience <> 'company')
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
DROP POLICY IF EXISTS skill_delete ON skill;
CREATE POLICY skill_delete ON skill
  FOR DELETE
  USING (
    (user_id = current_setting('app.current_user_id', true) AND audience <> 'company')
    OR (audience = 'company' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
  );
-- Learned skills and the earlier texts of every skill (drizzle/0317_learned_skills.sql; keep identical).
-- A co-worker adds and improves learned ones, always unread; never one a person wrote or switched off.
DROP POLICY IF EXISTS skill_learn_add ON skill;
CREATE POLICY skill_learn_add ON skill
  FOR INSERT
  WITH CHECK (
    user_id = current_setting('app.current_user_id', true) AND learned AND coworkers_only AND review AND written_by = 'coworker'
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker')
  );
DROP POLICY IF EXISTS skill_learn_change ON skill;
CREATE POLICY skill_learn_change ON skill
  FOR UPDATE
  USING (
    learned AND audience = 'company' AND written_by <> 'person' AND (enabled OR coworkers_only)
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker')
  )
  WITH CHECK (
    learned AND coworkers_only AND review AND written_by = 'coworker'
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker')
  );
ALTER TABLE skill_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE skill_version FORCE ROW LEVEL SECURITY;
-- The skill's own row security holds inside these: only skills this person may read count.
DROP POLICY IF EXISTS skill_version_read ON skill_version;
CREATE POLICY skill_version_read ON skill_version
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM skill s
      WHERE s.id = skill_id AND (
        s.user_id = current_setting('app.current_user_id', true)
        OR skill_version.audience = 'company'
        OR (skill_version.audience = 'proposed' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
      )
    )
  );
DROP POLICY IF EXISTS skill_version_add ON skill_version;
CREATE POLICY skill_version_add ON skill_version
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM skill s
      WHERE s.id = skill_id AND (
        (s.user_id = current_setting('app.current_user_id', true) AND s.audience <> 'company')
        OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
        OR (s.learned AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker'))
      )
    )
  );

-- ─── Everyone's assistant chats, for the reads that ask for them (drizzle/0314; keep identical) ──
-- Members read each other's chats with the assistant (owner, 2026-12-30). Only a transaction that
-- sets app.company_chats (src/lib/server/chat/conversation-search.ts, companyChats) sees the
-- colleagues' rows; every other read stays the person's own, so no chat is ever continued, listed
-- or remembered as somebody else's. Writes stay the owner's.
DROP POLICY IF EXISTS chat_session_company_read ON chat_session;
CREATE POLICY chat_session_company_read ON chat_session
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND current_setting('app.company_chats', true) = 'on'
  );
DROP POLICY IF EXISTS chat_message_company_read ON chat_message;
CREATE POLICY chat_message_company_read ON chat_message
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND current_setting('app.company_chats', true) = 'on'
  );
