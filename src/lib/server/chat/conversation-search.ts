import { sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * Search over the company's assistant chats: assistant.conversation_search (the brain, ee, the
 * History tab). Every member reads everyone's (owner, 2026-12-30: "it's a workplace"). The few older
 * messages a chat turn carries (relatedMessages) stay the person's own.
 *
 * - any word of the query matches, in any word form, in English and German (chat_message.search_tsv,
 *   drizzle/0311); a word the chats hold rarely counts more than one they are full of;
 * - only what was said: the person's messages and the replies. Tool lines, thinking, and turns the
 *   person edited and sent again (turn-edit.ts) are never found;
 * - row level security shows a person only their own rows, so no other read of the chats ever mixes
 *   people up; only a read inside `companyChats` sees the colleagues' (drizzle/0314).
 *
 * No model and no embedding: one database read.
 */

/** How many older messages a turn carries at most, and how much of each. */
export const RELATED_MESSAGES = 6
export const RELATED_MESSAGE_CHARS = 400
/** The part of a message the related search reads: a pasted document is not a query. */
const RELATED_QUERY_CHARS = 1_000

const HIT_CHARS = 700
const NEIGHBOUR_CHARS = 300
/** Messages before and after the one an `around` read names. */
const AROUND_EACH_SIDE = 5
const AROUND_NEIGHBOUR_CHARS = 1_500
const AROUND_HIT_CHARS = 12_000

export type FoundMessage = {
  id: string
  role: 'user' | 'assistant'
  /** ISO time the message was sent. */
  at: string
  text: string
  /** The text is an excerpt: read it whole with `around`. */
  shortened: boolean
}

export type ConversationHit = FoundMessage & {
  sessionId: string
  /** Whose chat it is. */
  personId: string
  /** The message right before and after it in the same chat. */
  before: FoundMessage | null
  after: FoundMessage | null
}

export type ConversationSearch = {
  query?: string
  /** Calendar days (YYYY-MM-DD) in `timeZone`, both included. */
  from?: string
  to?: string
  timeZone: string
  order: 'relevance' | 'newest'
  limit: number
  offset: number
}

/** Opens the colleagues' chats for the reads in `run` only: for a company member the caller has checked. */
export const companyChats = <T>(db: AppDatabase, run: (db: AppDatabase) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_chats', 'on', true)`)
    return run(tx as unknown as AppDatabase)
  })

/** `t` is this person's; null: anyone's (inside `companyChats`). */
const of = (t: SQL, userId: string | null): SQL => (userId === null ? sql`true` : sql`${t}.user_id = ${userId}`)

/** A message someone said, still part of the chat: `t` is the chat_message alias. */
const said = (t: SQL, userId: string | null): SQL => sql`${of(t, userId)}
  AND ${t}.role IN ('user', 'assistant') AND ${t}.content <> ''
  AND ${t}.metadata->>'variant' IS NULL AND ${t}.metadata->>'supersededBy' IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM chat_message old WHERE old.user_id = ${t}.user_id
      AND old.id = (${t}.metadata->>'turnOf')::uuid AND old.metadata->>'supersededBy' IS NOT NULL)`

/**
 * The query's words as tsqueries, one per word stem. A word that is a stop word in either language is
 * left out, unless the query holds nothing else ("war": German "was", an English noun).
 */
const terms = (query: string): SQL => sql`words AS (
    SELECT to_tsvector('english', w) AS en, to_tsvector('german', w) AS de
    FROM unnest(tsvector_to_array(to_tsvector('simple', ${query}::text))) AS w),
  terms AS (
    SELECT DISTINCT (SELECT string_agg(quote_literal(l), ' | ' ORDER BY l) FROM unnest(tsvector_to_array(en || de)) AS l)::tsquery AS q
    FROM words
    WHERE (length(en) > 0 AND length(de) > 0)
      OR (length(en) + length(de) > 0 AND NOT EXISTS (SELECT 1 FROM words WHERE length(en) > 0 AND length(de) > 0))),
  any_term AS (SELECT string_agg('(' || q::text || ')', ' | ')::tsquery AS q FROM terms)`

/** An excerpt around the matched words, or the start of the text when none is in it (a neighbour). */
const excerpt = (text: SQL, chars: number): SQL => sql`CASE
    WHEN length(${text}) <= ${chars}::int THEN ${text}
    WHEN any_term.q IS NULL THEN left(${text}, ${chars}::int)
    WHEN to_tsvector('german', left(${text}, 100000)) @@ any_term.q
      THEN left(ts_headline('german', left(${text}, 100000), any_term.q, 'StartSel="", StopSel="", MaxWords=45, MinWords=15, MaxFragments=2, FragmentDelimiter=" … "'), ${chars}::int)
    WHEN to_tsvector('english', left(${text}, 100000)) @@ any_term.q
      THEN left(ts_headline('english', left(${text}, 100000), any_term.q, 'StartSel="", StopSel="", MaxWords=45, MinWords=15, MaxFragments=2, FragmentDelimiter=" … "'), ${chars}::int)
    ELSE left(${text}, ${chars}::int) END`

/** chat_message.created_at is a UTC timestamp without a zone; read as text so no driver zone applies. */
const isoAt = (t: SQL): SQL => sql`to_char(${t}.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`

type HitRow = {
  id: string
  session_id: string
  user_id: string
  role: FoundMessage['role']
  at: string
  text: string
  shortened: boolean
  total: number
  before: FoundMessage | null
  after: FoundMessage | null
}

const neighbour = (userId: string | null, side: 'before' | 'after'): SQL => {
  const m = sql.raw('n')
  const [cmp, dir] = side === 'before' ? [sql.raw('<'), sql.raw('DESC')] : [sql.raw('>'), sql.raw('ASC')]
  return sql`(SELECT json_build_object('id', n.id, 'role', n.role, 'at', ${isoAt(m)},
      'text', left(n.content, ${NEIGHBOUR_CHARS}::int), 'shortened', length(n.content) > ${NEIGHBOUR_CHARS}::int)
    FROM chat_message n
    WHERE n.session_id = p.session_id AND ${said(m, userId)}
      AND (n.created_at, n.id) ${cmp} (p.created_at, p.id)
    ORDER BY n.created_at ${dir}, n.id ${dir} LIMIT 1)`
}

/** Finds messages in one person's chats, or with null in everyone's (inside `companyChats`); `total` counts every match, not only this page. */
export async function searchConversations(
  db: AppDatabase,
  userId: string | null,
  input: ConversationSearch,
): Promise<{ hits: ConversationHit[]; total: number }> {
  const query = input.query?.trim() || null
  const m = sql.raw('m')
  const day = sql`((m.created_at AT TIME ZONE 'UTC') AT TIME ZONE ${input.timeZone})::date`
  const byScore = query !== null && input.order === 'relevance' ? sql`scores.score DESC NULLS LAST,` : sql``
  const rows = (await db.execute(sql`
    WITH ${terms(query ?? '')},
    docs AS MATERIALIZED (
      SELECT m.id, m.session_id, m.created_at, strip(m.search_tsv) AS v
      FROM chat_message m CROSS JOIN any_term
      JOIN chat_session s ON s.id = m.session_id AND s.user_id = m.user_id AND s.mode = 'default'
      WHERE ${said(m, userId)}
        AND ${query === null ? sql`true` : sql`m.search_tsv @@ any_term.q`}
        AND (${input.from ?? null}::date IS NULL OR ${day} >= ${input.from ?? null}::date)
        AND (${input.to ?? null}::date IS NULL OR ${day} <= ${input.to ?? null}::date)),
    size AS (SELECT count(*)::float8 AS n FROM chat_message m WHERE ${said(m, userId)}),
    matched AS MATERIALIZED (SELECT docs.id, terms.q FROM docs JOIN terms ON docs.v @@ terms.q),
    weights AS (
      SELECT q, ln(1 + (max(size.n) - count(*) + 0.5) / (count(*) + 0.5)) AS weight
      FROM matched CROSS JOIN size GROUP BY q),
    scores AS (SELECT matched.id, sum(weight) AS score FROM matched JOIN weights USING (q) GROUP BY matched.id),
    page AS (
      SELECT ranked.*, m.user_id, m.role, m.content FROM (
        SELECT docs.id, docs.session_id, docs.created_at, count(*) OVER () AS total,
          row_number() OVER (ORDER BY ${byScore} docs.created_at DESC, docs.id DESC) AS place
        FROM docs LEFT JOIN scores ON scores.id = docs.id
        ORDER BY place LIMIT ${input.limit}::int OFFSET ${input.offset}::int) ranked
      JOIN chat_message m ON m.id = ranked.id)
    SELECT p.id, p.session_id, p.user_id, p.role, ${isoAt(sql.raw('p'))} AS at, ${excerpt(sql.raw('p.content'), HIT_CHARS)} AS text,
      length(p.content) > ${HIT_CHARS}::int AS shortened, p.total::int AS total,
      ${neighbour(userId, 'before')} AS before, ${neighbour(userId, 'after')} AS after
    FROM page p CROSS JOIN any_term ORDER BY p.place`)) as unknown as HitRow[]
  return {
    total: rows[0]?.total ?? 0,
    hits: [...rows].map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      personId: r.user_id,
      role: r.role,
      at: r.at,
      text: r.text,
      shortened: r.shortened,
      before: r.before,
      after: r.after,
    })),
  }
}

/** A message with the ones around it in its chat, oldest first, of one person or with null of anyone (inside `companyChats`); null: no such message. */
export async function messagesAround(
  db: AppDatabase,
  userId: string | null,
  messageId: string,
): Promise<{ sessionId: string; personId: string; messages: FoundMessage[] } | null> {
  const m = sql.raw('m')
  const near = (cmp: string, dir: string) => sql`(SELECT m.id, m.role, m.content, m.created_at FROM chat_message m, hit
      WHERE m.session_id = hit.session_id AND ${said(m, userId)} AND (m.created_at, m.id) ${sql.raw(cmp)} (hit.created_at, hit.id)
      ORDER BY m.created_at ${sql.raw(dir)}, m.id ${sql.raw(dir)} LIMIT ${AROUND_EACH_SIDE}::int)`
  const rows = (await db.execute(sql`
    WITH hit AS (
      SELECT m.id, m.session_id, m.user_id, m.role, m.content, m.created_at FROM chat_message m
      JOIN chat_session s ON s.id = m.session_id AND s.user_id = m.user_id AND s.mode = 'default'
      WHERE m.id = ${messageId}::uuid AND ${said(m, userId)}),
    near AS (${near('<', 'DESC')} UNION ALL (SELECT id, role, content, created_at FROM hit) UNION ALL ${near('>', 'ASC')}),
    sized AS (SELECT near.*, CASE WHEN near.id = hit.id THEN ${AROUND_HIT_CHARS}::int ELSE ${AROUND_NEIGHBOUR_CHARS}::int END AS chars, hit.session_id, hit.user_id FROM near, hit)
    SELECT id, session_id, user_id, role, ${isoAt(sql.raw('sized'))} AS at, left(content, chars) AS text, length(content) > chars AS shortened
    FROM sized ORDER BY created_at, id`)) as unknown as Array<FoundMessage & { session_id: string; user_id: string }>
  const [first] = rows
  if (!first) return null
  return {
    sessionId: first.session_id,
    personId: first.user_id,
    messages: [...rows].map((r) => ({ id: r.id, role: r.role, at: r.at, text: r.text, shortened: r.shortened })),
  }
}

/**
 * The person's own older messages, from their OTHER chats, that share a telling word with `text`:
 * at most RELATED_MESSAGES of at most RELATED_MESSAGE_CHARS, oldest first. A word found in more than
 * a tenth of their messages (and in more than five) tells nothing, so "ok, danke" brings nothing.
 */
export async function relatedMessages(
  db: AppDatabase,
  userId: string,
  input: { sessionId: string; text: string; exclude: readonly string[] },
): Promise<FoundMessage[]> {
  const query = input.text.trim().slice(0, RELATED_QUERY_CHARS)
  if (!query) return []
  const m = sql.raw('m')
  const rows = (await db.execute(sql`
    WITH ${terms(query)},
    docs AS MATERIALIZED (
      SELECT m.id, m.session_id, m.created_at, strip(m.search_tsv) AS v
      FROM chat_message m CROSS JOIN any_term
      JOIN chat_session s ON s.id = m.session_id AND s.user_id = ${userId} AND s.mode = 'default'
      WHERE ${said(m, userId)} AND m.role = 'user' AND m.search_tsv @@ any_term.q),
    size AS (SELECT count(*)::float8 AS n FROM chat_message m WHERE ${said(m, userId)} AND m.role = 'user'),
    matched AS MATERIALIZED (SELECT docs.id, terms.q FROM docs JOIN terms ON docs.v @@ terms.q),
    weights AS (
      SELECT q, ln(1 + (max(size.n) - count(*) + 0.5) / (count(*) + 0.5)) AS weight
      FROM matched CROSS JOIN size GROUP BY q
      HAVING count(*) <= greatest(5, max(size.n) / 10)),
    top AS (
      SELECT d.id, d.created_at
      FROM docs d JOIN matched ON matched.id = d.id JOIN weights w ON w.q = matched.q
      WHERE d.session_id::text <> ${input.sessionId}
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify(input.exclude)}::jsonb) x WHERE x = d.id::text)
      GROUP BY d.id, d.created_at
      ORDER BY sum(w.weight) DESC, d.created_at DESC LIMIT ${RELATED_MESSAGES}::int),
    best AS (SELECT m.id, m.role, m.content, m.created_at FROM top JOIN chat_message m ON m.id = top.id)
    SELECT best.id, best.role, ${isoAt(sql.raw('best'))} AS at, ${excerpt(sql.raw('best.content'), RELATED_MESSAGE_CHARS)} AS text,
      length(best.content) > ${RELATED_MESSAGE_CHARS}::int AS shortened
    FROM best CROSS JOIN any_term ORDER BY best.created_at, best.id`)) as unknown as FoundMessage[]
  return [...rows].map((r) => ({ id: r.id, role: r.role, at: r.at, text: r.text, shortened: r.shortened }))
}

/** The last messages of one of the person's chats, oldest first; empty when the session is no chat of theirs. */
export async function recentChatLines(
  db: AppDatabase,
  userId: string,
  sessionId: string,
  limit: number,
): Promise<Array<{ role: FoundMessage['role']; text: string }>> {
  const rows = (await db.execute(sql`
    SELECT role, content AS text FROM (
      SELECT m.id, m.role, m.content, m.created_at FROM chat_message m
      WHERE m.session_id::text = ${sessionId} AND ${said(sql.raw('m'), userId)}
      ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit}::int) last
    ORDER BY created_at, id`)) as unknown as Array<{ role: FoundMessage['role']; text: string }>
  return [...rows].map((r) => ({ role: r.role, text: r.text }))
}
