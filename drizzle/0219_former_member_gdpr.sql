-- Wish f3bd0f54 (GDPR): a removed member keeps no name or email in the company.
-- Members removed before this release: anonymize what still names them (call
-- chat authors, transcript speakers, calendar attendee rows, other members'
-- person entities and their aliases), then blank the kept name/email.
-- Data only: the columns stay (expand-only); dropping them is a later contract.
UPDATE "call_chat_message" m SET "author_name" = 'Former member'
  FROM "former_member" f WHERE m."author_id" = f."user_id";
UPDATE "call_transcript_segment" s SET "speaker_name" = 'Former member'
  FROM "former_member" f WHERE s."speaker_id" = f."user_id";
UPDATE "calendar_attendees" a SET "name" = 'Former member', "email" = NULL
  FROM "former_member" f WHERE a."member_id" = f."user_id";
WITH hit AS (
  SELECT ce."id", f."user_id" AS removed,
         row_number() OVER (PARTITION BY ce."user_id", f."user_id" ORDER BY ce."id") AS n
  FROM "canonical_entity" ce
  JOIN "former_member" f ON ce."entity_type" = 'person' AND (
       (btrim(f."name") <> '' AND (lower(ce."label") = lower(btrim(f."name")) OR ce."canonical_key" = lower(btrim(f."name"))))
    OR (btrim(f."email") <> '' AND (lower(ce."label") = lower(btrim(f."email")) OR ce."canonical_key" = lower(btrim(f."email"))))
    OR EXISTS (SELECT 1 FROM "entity_alias" ea WHERE ea."canonical_entity_id" = ce."id"
               AND ea."alias_text" IN (btrim(f."name"), btrim(f."email")) AND ea."alias_text" <> ''))
), alias_gone AS (
  DELETE FROM "entity_alias" ea USING hit WHERE ea."canonical_entity_id" = hit."id"
)
UPDATE "canonical_entity" ce
  SET "label" = 'Former member',
      "canonical_key" = 'former-member:' || hit.removed || CASE WHEN hit.n = 1 THEN '' ELSE ':' || hit.n END
  FROM hit WHERE ce."id" = hit."id";
UPDATE "former_member" SET "name" = '', "email" = '';
