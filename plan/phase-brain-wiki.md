# Company brain: the wiki and the company graph, side by side

**Status:** PLAN, 2026-12-03, waiting for the owner's go. The owner's answers are in §1.
**Builds on:** `plan/phase-company-brain.md`: §3 (knowledge model), §4 (visibility), §5 (decision shape picks the engine), §8 (EigenMesh as a clean room), CB0 (eval), CB5 (company graph), CB6 (reporting contract), CB7 (context on every turn).
**Method:** Andrej Karpathy's "LLM Wiki" (gist `karpathy/442a6bf555914893e9891c11519de94f`, 2026-04-04). An LLM incrementally builds and maintains a persistent wiki between the raw sources and the questions. The knowledge is "compiled once and then kept current, not re-derived on every query."

## 1. The owner's decisions (2026-12-03)

1. **One company wiki.** There are no personal or per-group wikis.
2. **The wiki is for the brain, not for people to read.** It gives the agent a fast overview of the whole company, both in chat and in the background, and it feeds retrieval and answers.
   - There is **no wiki page in the app**. People reach the wiki only through the assistant, and only to correct it.
   - Because of the TOP PRIO rule, the read and correction tools are also registry tools, so the `ee` CLI reaches them too.
3. **The brain writes the wiki; people correct it by telling the brain.** A correction becomes a source, so it survives the next rewrite.
4. **Status pages (M3, `plan/concept-memory-one-door.md` §2.3) stay separate** and don't overlap with the wiki. They are the human-facing "what's going on". Status pages never read from the wiki, and the wiki has no "Now" section.
5. **Build the wiki alongside the company graph (CB5) and benchmark them against each other** on the same questions.

## 2. What exists today (and the graph question)

**The graph is there and in use. What's missing is the company-scale graph.**

- **eigenEnterprise runs EigenMesh's memory structure** (the September copy, `897ff29a`):
  - an Apache AGE graph of thoughts, entities, mentions, relations and temporal events (`src/lib/server/graph/age.ts`, `graph-sync-worker.ts`);
  - materialised neighbours (`thought_neighbor`);
  - Leiden communities with summaries from the nightly consolidation (`src/lib/server/consolidation/runner.ts`).
- **Retrieval uses the graph the way EigenMesh does** (`src/lib/server/retrieval/retrieve-evidence.ts`):
  - vector + lexical, plus graph-derived candidates (community bundles, top entities, neighbours, temporal);
  - then RRF and a reranker;
  - no live Cypher traversal at query time. EigenMesh today has the same line in the same file.
- **The gap is scope, not structure.** Every node carries `user_id`, and every query filters on it. So each person has their own graph and their own "Acme", and nothing from Drive, messages, calls or mail goes in.
  - CB5 (one company graph with access keys) and CB6 (modules reporting into it) were planned for stage 2 of the company-brain plan. They weren't started: the wish rounds since 2026-11-23 took the capacity.
- **EigenMesh has moved on since the copy.** It added query expansion (`expand-personalization-queries.ts`, `expansion-candidates.ts`), the relevance floor (`relevance-floor.ts`) and `thought-ann.ts`. None of these are ported.

## 3. The model: one intake, two compilers, three ways to answer

```
SOURCES     modules report what happened (CB6): items with owner, audience, dial, version
   │        one ingest worker, idempotent per source version, deletions + narrowed dials propagated
   ├──► GRAPH COMPILER  → company graph (CB5): entities, activity edges, content nodes, embeddings
   │                       everything, with access keys; search filters by the asker BEFORE ranking
   └──► WIKI COMPILER   → company wiki: index · pages · log · schema
                           only content whose audience is the whole company (wiki text is quotable)
ANSWER      arm A graph (brain.search) · arm B wiki (index in context + page reads) · arm C both
```

- **Both compilers share entity resolution.** One Acme in the graph is one wiki page `org/acme`, bound by the graph's entity id. The graph also supplies the candidates for "which pages does this source touch".
- **The two are complementary by design:**
  - The wiki holds the compiled company overview: what we do, customers, projects, products, decisions and who owns what. Its index sits in every turn, so the brain always has the whole company in view without a search.
  - The graph holds everything else, including what only the asker may see (their DMs, mailboxes, calls and private thoughts). It is reached through `brain.search` with access filtered first.
  - The benchmark (W6) decides how much each carries.

### 3.1 What may feed the wiki

The wiki's audience is everyone in the company, and anything on a page can be quoted. So:

- **In:**
  - content shared with everyone: Drive files shared company-wide, public channels, company-visible Memory documents and projects, website pages, the brand;
  - corrections (§4.4);
  - activity edges, which are team-visible metadata (§4 axis B).
- **Never in:** DMs, private channels, mailboxes, call transcripts (their audience is the participants), private thoughts, or anything shared with some people only. These stay graph-only.
- **Meta level:** the `brain.meta_level` Jev kind (shared / abstract / private, from CB6) runs in shadow first. Until it is enforced, the wiki takes only content shared with everyone, so nothing is quoted outside its dial. Once it is enforced, items marked abstract or private are dropped from wiki intake too.
- **The wiki tracks the work, not the people doing it** (owner, 2026-12-03). Its subjects are projects, outcomes, stakeholders, thoughts and roles. People appear on those pages only as owners and role holders ("Owner: Martin" on a project page; "Design — Martin" on the role page).
  - There is never a page that collects what one person does: no "leads X, owns Y, did Z yesterday". Such a page would have to be rewritten on every change, and a company runs on projects, tasks and ownership, not on per-person digests.
  - Activity edges ("12 edits this week") never land on the wiki at all. They stay in the graph.
- **A person page holds only stable facts** that a camera or a CV could show, and that don't change from day to day: job title, skills, education, contact details.
  - It is built by code from the person's own profile, with no LLM text. It is written once and changes only when the profile does.
  - Personal data (address, age) goes on the page only if the person entered it in their profile and made it visible to the company. The page can be quoted to every colleague, so it can never contain more than the profile already shows.

### 3.2 The wiki's parts (Karpathy's three layers)

| Layer | Here |
|---|---|
| Raw sources | the reported items. Immutable; the wiki cites them by id + version |
| The wiki | Markdown pages owned by the brain. Page kinds come from the schema (default: `company` overview, `project`, `outcome` (decisions and results), `stakeholder` (customers, partners, investors, suppliers), `topic` (thoughts and themes), `product`, `role`, `person` (stable profile facts only, §3.1), `source` (a summary of one substantial document), `glossary`) |
| `index` | one line per page (`slug · kind · one sentence · last updated · source count`), grouped by kind. Updated on every change and read first on every turn. Past about 300 pages it becomes two levels: a top index of kind indexes |
| `log` | append-only: `[date] ingest \| source`, `query-filed`, `lint`, `correction \| person`, `revert` |
| Schema | a per-company conventions page: page kinds, section templates, link and citation rules. Seeded with defaults. Admins change it through a tool; the brain may propose changes, which are logged |

**Storage:**
- Postgres is the source of truth, at company scope: `brain_wiki_page`, `brain_wiki_revision` (append-only, with the source and run that caused each change, plus cost), `brain_wiki_citation` (page section ↔ source id + version), `brain_wiki_log`, `brain_wiki_schema`.
- The tables are not in Drive, because the wiki is not for people to read. They are included in the company export.
- RLS: members read, through the brain or the CLI. Only the compile worker writes, plus the correction and revert tools.

## 4. Operations (decision shape picks the engine)

### 4.1 Ingest (a job per source version)
1. **Structure:**
   - load the source text and its graph entities;
   - candidate pages = pages bound to those entities + the index lines lexical recall finds.
2. **Jev:**
   - "Does this source change page X?" (yes/no per candidate, in one batch);
   - "Does it need a new page, and of which kind?" (a closed set from the schema).
   - "Does this source contradict a claim on page X?" (yes/no per claim). Karpathy notes contradictions at ingest, not only in lint: the old claim is marked superseded or disputed right away.
   - "Is this source substantial enough for its own summary page?" (yes/no). A document gets a `source` summary page, as in Karpathy's flow; a single channel message only updates other pages.
3. **LLM:** rewrites only the affected sections and their index lines, citing the source. It writes; it doesn't decide.
4. **Post-model code:**
   - validates the Markdown, that links resolve to existing slugs, and that citations name real sources;
   - stores a revision, the citations and a log line.
5. **Deleted source or narrowed dial:** every section that cites it is recompiled without it. A section left with no live citation is removed. This is a Keeps test.

### 4.2 Query
- **Every turn carries the wiki index** within a token budget (the wiki slice of CB7), plus the `company` overview page.
- **Tools:** `brain.wiki_read(slugs)`. Answers cite pages, and pages cite sources, so the source trail survives.
- **Wiki search at scale:** Karpathy finds the index alone enough up to about 100 sources and hundreds of pages; beyond that he adds hybrid search (BM25 + vector + LLM rerank, e.g. qmd). We get it as `brain.wiki_search`, which reuses our own lexical + vector + rerank over pages. It is built in W4, but only used when the index no longer fits the turn budget.
- **Filing answers back:**
  - Jev decides "Is this answer durable company knowledge?";
  - only when every citation is company-audience (a structure check);
  - then the LLM writes it as a `topic` page.

### 4.3 Lint (nightly, next to consolidation)
- **Structure:** orphan pages, broken links, sections without live citations, index drift, and hubs (pages many others link to). The wiki's own links form a graph.
- **Missing pages:** a concept, project or stakeholder named on several pages without its own page. Jev decides "deserves a page?" and the LLM writes it from the citing sources.
- **Data gaps** (Karpathy: "suggesting new questions to investigate"): Jev decides that a page lacks something the company would know, such as a project with no owner or outcome. The brain then asks the role holder or owner a question through the existing questions module. This is a normal question to a person; the wiki itself stays hidden.
- **Jev:**
  - contradiction (two claims about the same entity, yes/no);
  - stale (is a claim superseded by a newer source, yes/no).
- **LLM:** rewrites the sections it resolved. With low confidence it marks the claim *disputed* on the page, so the brain hedges. There is no human queue (§1.2).

### 4.4 Corrections (through the assistant)
- **The flow:** "That's wrong, Acme's price is $40" → `brain.wiki_correct(slug, statement)`.
  - The correction becomes a source: owned by the person, audience everyone, logged with their name.
  - Jev decides which claim it overrides, and the LLM rewrites the section.
- **Who:** any member may correct. Admins may revert a revision (`brain.wiki_revert`) or rebuild the wiki from its sources (`brain.wiki_rebuild`).

### 4.5 Registry tools (memory module, `brain.*` namespace)
- `brain.wiki_index`, `brain.wiki_read`, `brain.wiki_log`, `brain.wiki_history`
- `brain.wiki_correct`
- `brain.wiki_revert`, `brain.wiki_rebuild`, `brain.wiki_schema_get`, `brain.wiki_schema_set` (admin)
- `brain.search` (graph, CB5)

No UI action exists, so nothing is added to the parity debt list.

## 5. The benchmark

- **Arms:**
  - **A0:** today's per-person retrieval (baseline);
  - **A:** company graph (`brain.search`);
  - **B:** wiki only (index in context + `brain.wiki_read`);
  - **C:** both.
- **Same fixture:** CB0's seeded company.
- **Suites:** Knows (22), Keeps (20), plus a new **Overview** suite: whole-company questions that embeddings answer badly, e.g.:
  - "what are we working on with Acme and where does it stand"
  - "who owns what"
  - "what did we decide about pricing and when"
  - "summarise our customers"
- **Measured per arm:**
  - correct and cited answers, by question type (overview / multi-hop / needle fact / content only the asker may see);
  - leaks (must be 0);
  - tokens and cost per answer;
  - latency;
  - ingest cost per item;
  - freshness: a question asked right after a change.
- **Where it runs:**
  - in CI: static recall (did the arm surface the gold source or page) on the mock gateway;
  - before each release and at W6: the full answer grading on real models (`npm run eval:brain -- --mode chat --provider platform --arm A|B|C`).
- **Expected:** the wiki wins overview and synthesis, the graph wins needle facts and private content, and C is best. The measurement decides the default; the expectation doesn't.

## 6. Milestones

Each milestone is test-first and ends committed and pushed. Lanes run in `.claude/worktrees/`.

**W0 · Benchmark first.** *(small; day 1)*
- **Build:**
  - the Overview suite;
  - an `--arm` flag in `evals/brain`;
  - the static recall metric.
- **Done when:** the A0 baseline is recorded in `progress.md`.

**W1 · Intake spine (CB6, slim).**
- **Build:**
  - a `brain` section in the module manifest with `report(event)` → items (owner, audience, dial, version, text);
  - a kernel ingest worker on the job queue: idempotent per source version, with deletions and narrowed dials propagated;
  - first reporters: Memory (company documents and projects), Drive (company-shared files, with the office parsers), Messages (public channels), Website pages;
  - `brain.meta_level` in shadow;
  - cost per item measured.
- **Done when:** a reported item reaches both compiler queues with the right audience, and a deletion reaches them too.

**W2 · Company graph (CB5).** *(lane, parallel to W3)*
- **Build:**
  - company entities (one Acme) and activity edges from a closed vocabulary;
  - content nodes with owner, audience and dial, plus embeddings;
  - an AGE company graph with access keys;
  - entity resolution at company scope;
  - `brain.search` with access filtered before ranking;
  - port EigenMesh's post-copy retrieval: query expansion, relevance floor, thought ANN.
  - **Reference:** the EigenMesh repo at `~/+Code/eigen` (owner, 2026-12-03). Its graph, entity resolution and retrieval are the baseline to rebuild at company scale.
- **Done when:** Keeps passes on arm A, and Knows ≥ A0.

**W3 · Wiki store and compiler.** *(lane, parallel to W2)*
- **Build:**
  - the tables, migration and journal entry;
  - the seeded schema;
  - the ingest compiler of §4.1, with gateway call type `brain.wiki_compile`, cost per run, and a spend cap per company;
  - Jev kinds `brain.wiki_touches`, `brain.wiki_new_page`, `brain.wiki_source_page` and `brain.wiki_contradicts`, status `shadow` (not yet reviewed). The compiler acts on their decisions anyway, because the wiki itself is in shadow: no turn reads it until W4 builds the tools and W6 decides the default. *(Changed 2026-12-03: a "no change" fallback while in shadow would leave nothing to benchmark.)*
  - role pages (role → holder) and person pages built by code from profile facts only, with no activity on them;
  - pages bound to W2's entity ids. Until W2 lands, a stub resolver keyed on the existing company-visible `canonical_entity`.
- **Done when:** the fixture compiles to a wiki whose index covers every fixture customer and project, and every section cites a live source.

**W4 · Query path.**
- **Build:**
  - the wiki index and overview page in every turn's context (budgeted);
  - the `brain.wiki_*` read tools;
  - citations through pages to sources;
  - filing answers back (`brain.wiki_file_answer`).
- **Done when:** arm B runs in the eval.

**W5 · Lint and corrections.**
- **Build:**
  - the nightly lint of §4.3;
  - `brain.wiki_correct`, `brain.wiki_revert`, `brain.wiki_rebuild`;
  - the source-deletion Keeps tests.
- **Done when:** a correction survives a recompile, a deleted source leaves no trace on any page, and lint finds the seeded contradiction.

**W6 · Benchmark and decide.**
- **Build:** runs of arms A0, A, B and C on real models, results in `progress.md`.
- **Then:** the owner picks the default arm. An arm that loses everywhere is announced before it's removed.

```
day 1:   W0 ── W1
then:    W2 (graph) ‖ W3 (wiki)      ← two worktrees, disjoint files
then:    W4 → W5 → W6
```

**Shared files the orchestrator merges:** module manifests (the `brain` section), `modules/decision-kinds.ts`, the gateway call types, `drizzle/meta/_journal.json`, `modules/orchestrator/brain.ts` (turn context).

## 7. Where we depart from the gist, on purpose

| Gist | Here | Why |
|---|---|---|
| "You read it; the LLM writes it." Obsidian sits next to the agent | Nobody reads it; only the brain does. People correct it through the assistant | Owner §1.2. The human-facing surface is Status pages |
| A personal wiki | A company wiki with one audience, everyone | Visibility rules (§3.1) |
| Ingest one source at a time and discuss it with the human | Automatic, per reported source version, with no discussion | A company produces sources continuously; corrections replace the discussion |
| Files in a git repo; frontmatter for metadata | Postgres rows with revisions; metadata as columns | RLS, export and deletion propagation. A git mirror into `gitstore`'s reserved `memory/` folder is possible later |
| The LLM decides what to update and writes it | Jev decides, the LLM writes | Decision shape picks the engine (§5 of the company-brain plan) |

## 8. Consequences to know about

- **Mail and calls never feed the wiki.** Their audience isn't the whole company, so they reach answers only through the graph (arm A or C). This follows from decision §1.1.
- **The company wiki is thin until company-shared content exists.** A company whose knowledge sits in DMs and mailboxes gets a short wiki. This shows up in the benchmark as the graph's share.
- **Nothing is removed.** Today's per-person retrieval stays as arm A0 until W6 decides.

## Appendix A · W2 design (from reading `~/+Code/eigen`, 2026-12-03)

- **EigenMesh's graph hasn't changed structurally since our September copy** (195 commits, none to the graph model). So W2 is mostly new build at company scope. We port algorithms and prompts, not files.
- Worth taking from the commits since the copy:
  - JSON mode for every LLM call that parses JSON (9afd0b1c);
  - zero entities is a valid result, while off-catalog types or invalid JSON throw (61e406ab);
  - the strict temporal contract (a8ecbeeb, c6d32976);
  - a mention of a project isn't membership (85194953).
- **New tables, not a scope column on `thought` / `canonical_entity`.** A scope column would mean rewriting every unique index, every Cypher guard and every reader, and it would mix personal memory into company search. The personal brain stays as it is.
  - `brain_entity`: kind from a closed set, `canonical_key` unique per kind, label, embedding, `member_user_id`, `merged_into`. An entity is visible to every member, because that it exists is a camera-level fact. Only content and edges carry access.
  - `brain_entity_alias` and `brain_resolution_log`.
  - `brain_content`, one per intake item: owner, audience, sealed text (company key), embedding, tsvector, occurred_at. Its `access_keys text[]` holds `u:<id>` for the owner and each audience member, `g:<gid>`, or `*` for everyone, with a GIN index.
  - `brain_activity`: actor entity, verb from a closed vocabulary, object entity, content id, at, `access_keys` copied from the content. Also `brain_content_entity` for mentions.
- **Access before ranking:** one function, `brainAccessCondition(reader)` (modelled on `reach.ts`), runs as `access_keys && $readerKeys`. It applies to vector, lexical and graph candidates alike, and a spec pins that every brain query goes through it. Filtered HNSW uses `hnsw.iterative_scan` or over-fetch with a check.
- **AGE:** a separate graph, `company_brain`, which is a projection of Postgres. Every edge carries `access_keys`, and the Cypher guard requires `$reader_keys`.
- **Entity resolution across people:**
  - normalised key → alias → embedding candidates → Jev decides same / different / new;
  - members resolve deterministically by email or id before any model runs;
  - a merge is a registry action.
- **Search:** ANN + lexical + RRF over `brain_content` with access filtered first, then Jev evidence relevance. Query expansion (role and project sub-queries) comes last, behind a Jev flag.
- **Later, after W2 ships:**
  - Leiden communities, with summaries keyed to the intersection of their sources' access keys;
  - salience, prune and repair.
- **Skip:** `relevance-floor.ts` (EigenMesh's eval tooling), and syncing the drifted shared retrieval files.
