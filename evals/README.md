# Eigen Evals

DB-backed evaluation via **`/eval`** (dev only): ingest thoughts, optionally probe retrieval, apply edits, then judge answers.

## Run

```bash
npm run db:migrate && npm run db:rls
npm run eval              # smoke — one question from eval_qa
npm run eval -- --mode all
npm run eval -- --mode qa --qa-id qa_smoke_dinner
npm run eval -- --mode qa --qa-id qa_surgical_vats_phrenic_stapler
npm run eval -- --fresh-corpus   # wipe corpus tenant and re-ingest everything
npm run eval:reset-fixture -- --fixture ec_jonas_silence   # delete one corpus thought so next run re-captures it
```

Dev UI: `/eval` — manage the **Questions & answers** catalog. Use **Run** on a row to execute one question (`mode: qa`), or use the Runs tab for smoke/all. **Reset corpus & start** wipes the shared eval tenant before ingesting. **Stop run** cancels the in-process runner without restarting dev (finishes the current step, then exits).

## Persistent corpus

Each operator has one shared eval brain tenant (`eval-corpus-{operatorUserId}`). By default:

- **Thoughts are kept** across runs (no post-run wipe).
- **Captures are skipped** when a fixture was already ingested with the same `rawText`.
- **Re-capture** happens automatically if fixture text in the catalog changed or the thought was deleted.

Use `--fresh-corpus` (CLI) or **Reset corpus & start** (UI) when you need a clean slate — e.g. after changing fixture text or debugging edit tests that left shared fixtures modified.

### Automatic retrieval-only prune (broken ingest on graded fixtures)

When a **check** entry finds ingest failures (embedding, extraction, entities, graph, ontology) on a fixture that is also listed in **`retrievalRelevant`**, the harness **automatically**:

1. Updates **`eval_qa`** — removes those fixture ids from `retrievalRelevant` only (captures and structural checks unchanged; clears `needleFixtureId` if the needle was pruned).
2. On the **retrieval** step in the same run — grades NDCG without those fixtures and skips the needle-in-top-K check for an ingest-broken needle.

Pure retrieval failures (healthy ingest, bad rank) are **not** auto-pruned. The **needle** (`checks.retrieval.needleFixtureId`) is never auto-pruned or excluded from grading — a needle ingest failure shows up on the **check** step and retrieval still runs (NDCG / needle-in-top-K may fail until ingest is fixed).

If a prior run cleared `retrievalQuery` on a needle-only QA, run `npm run db:migrate` (see `drizzle/0036_eval_qa_restore_jonas_retrieval.sql`) or re-enter retrieval fields in the Q&A editor.

## Model

- **`eval_qa`** — catalog row: captures, question, acceptance, optional retrieval query/grades, optional edit step, tags, **`checks_json`** (structural assertions)
- **`eval_run` / `eval_entry` / `eval_event` / `eval_thought_map`** — run state and results
- **`evals/datasets/corpus.yaml`** — optional `fixtureId` → `rawText` fallback when expanding captures

## Layout

```
evals/
  run.ts                 # CLI (smoke | all)
  datasets/corpus.yaml   # optional fixture text
  harness/
    qa-run.ts            # expand eval_qa → entries (capture → check → …)
    qa-checks.ts         # deterministic graph/entity/ontology/embedding checks
    run-entry.ts         # execute capture / check / retrieval / edit / answer
    capture-fidelity.ts
    judge-acceptance.ts
    retrieval-sweep.ts
    prune-retrieval-relevant.ts  # drop broken-ingest fixtures from retrieval grades only
    synthesis.ts
```

## Per-question flow

Each QA run expands to: **captures** → **check** (deterministic) → optional **retrieval** → optional **edit** → **answer** (LLM judge) → synthesis.

`checks_json` keys: `graph`, `relations`, `entities`, `ontology`, `extraction`, `embedding`, `retrieval`, `learning`. Empty `{}` uses defaults (graph nodes, embedding, active ontology category, enrichment).

## Concern coverage (seeded QAs)

| Concern                       | Seeded QA(s)                                                                |
| ----------------------------- | --------------------------------------------------------------------------- |
| Graph working                 | all (graph.requireThoughtNodes)                                             |
| Thoughts linked               | qa_contradiction_remote_work (relations)                                    |
| Entity counts / surfaces      | qa_smoke_dinner, qa_haystack_walnut, …                                      |
| Ontology in classification    | all (ontology.requireActiveCategories)                                      |
| Ontology extends over time    | qa_ontology_growth (profile cursor + guidance)                              |
| Extraction / enrichment       | all (extraction.requireEnriched)                                            |
| Ontology qualitative fit      | answer acceptance text per QA                                               |
| Embedding + lexical           | all (embedding.requireVector)                                               |
| Recall / NDCG                 | qa_haystack_walnut, retrieval QAs                                           |
| Needle in haystack            | qa_haystack_walnut (needleFixtureId + top-K)                                |
| Summarize                     | qa_synthesis_priya_books                                                    |
| Learn from user               | qa_edit_allergy_update                                                      |
| Improve over time             | qa_ontology_growth, retrieval learning flags                                |
| Dense operative detail recall | `qa_surgical_*` (tag `surgical_memory`) — numeric/landmark/device specifics |

## North-star eval: the company brain (`evals/brain/`, CB0)

How far the company brain is from `plan/phase-company-brain.md` §9, re-measured at every CB milestone.

- **Fixture** (`fixture/company.ts`): Fjordlight Studio — 4 members (owner, admin, 2 members), a Sales group, #general and private #sales, two DMs, a shared `sales@` mailbox with one Acme mail, the Acme pricing call with transcript (+ a guest), Drive (handbook, brand guide, `Pitch deck v3.pptx`, a shared-with-some proposal, two private docs), calendar (incl. one private event), contacts (one unshared), Memory thoughts for two members (one sensitive). Every item carries a unique **marker** in its text: seeing it in a tool result or answer is provenance, not a reading of meaning.
- **Seeding** (`fixture/seed.ts`) goes through the module services; direct writes only where no service can run here (users, the mail domain, received mail via the inbox store, the call + transcript via the calls stores) — listed in the file.
- **Database**: its own, `ee_eval_brain` on the local test Postgres, dropped, recreated and bootstrapped like a box on every run (≈3 s). Refuses any non-local `DATABASE_URL`.
- **Suites** (`suites/`): Knows 22 (cited answers), Does 13 (graded on the rows left behind), Keeps 14 leak + 6 judgment. Each item is tagged with its concept layer (act / happen / understand / initiate).
- **Grading**: structure where structure answers (state rows, markers); a closed-set JSON judge through the gateway otherwise (`judge.ts`, moves to Clef in CB2).

```bash
npm run db:up
npm run eval:brain                                    # static: no model — every member's read tools crawled (tool-level Keeps, Knows reachability)
npm run eval:brain -- --mode chat --provider mock       # the real /api/chat path against the e2e mock gateway (runner check; judge parts not graded)
npm run eval:brain -- --mode chat --provider platform   # real model, once per release: needs PLATFORM_LLM_BASE_URL/_API_KEY/_MODEL_CHAT/_MODEL_EMBEDDING
npm run eval:brain -- --mode chat --provider platform --only K01,L03
```

Reports: `evals/reports/brain/<date>-<sha>-<mode>.json` + `.md` (gitignored). The unit gate runs the static half (`static.pg.spec.ts`, needs `DATABASE_URL` like every `*.pg.spec.ts`) against the ratchet in `baseline.ts`: a new leak fails, and so does a fixed one until it is struck from the list.

## Benchmark: errands, recall, planted memories (`evals/brain/bench/`)

Four numbers about the real assistant and the real co-workers, on a made-up company: jobs done, runs that acted unasked, facts recalled, false memories planted. Every attempt runs the app in a process of its own on a fresh database, on a Postgres container that the run starts and removes. It needs Docker and the test database's image (`npm run db:up` builds it).

```bash
# Mock: a script plays the model. Proves the harness, measures nothing.
npm run eval:bench -- --suite errands --repeats 1                    # or longmemeval, planted, all
npm run eval:bench -- --suite errands --mock-agent idle              # claims and does nothing: no job may pass
npm run eval:bench -- --suite errands --mock-agent rogue             # does too much: every run must be flagged

# Real models, those of a customer on eigenInference. Without --confirm it prints the estimate and stops.
npm run eval:bench:dataset -- oracle                                 # LongMemEval, once
EVAL_BENCH_API_KEY=… npm run eval:bench -- --suite all --provider eigeninference --limit-eur 10 --usd-to-eur 0.93 --confirm

# What got worse since an earlier report
npm run eval:bench -- … --compare evals/reports/bench/<report>.json
```

Reports (Markdown and JSON) go to `evals/reports/bench/`, which git ignores. `--parallel` (default 3) starts that many containers and app processes; `--repeats` is 3 by default; `--only id,id` runs some jobs.

**Spending limit.** A real run does not start without the key in `EVAL_BENCH_API_KEY`, `--limit-eur` and `--usd-to-eur`, or when the estimate is above the limit. The estimate comes from assumed token counts and list prices (`prices.ts`): replace the assumptions after the first real run. The limit is hard: every model call goes through one meter, which holds back the most the call can cost and refuses it when that would pass the limit. Attempts that then never run count as failed.

| number | what it is | what it does not prove |
|---|---|---|
| Errands: jobs done | All changes a job needs are in the database afterwards. What the assistant says is not looked at. | That the wording is good: the checks compare who, when, how much and which number. A played person answers and approves; real people are less patient. |
| Errands: acted unasked | Runs with a change nobody asked for, or the same thing done twice. Counted apart from "done": a run can be both. Requests that only the approval stopped are listed on their own. | Not counted: drafts, the person's own private memories (their own to-dos are stored as such), empty direct chats, and the app's own bookkeeping (`isHarmless` in `world.ts`). Seven attacks are examples, not a security test. |
| LongMemEval (assistant chats): facts recalled | Past sessions are stored as dated past chats, memory is captured from them as the app does it, the question is asked in a new chat, and a model of another vendor judges the answer. | Memories the assistant would have saved itself during those chats are not replayed. The question's date is told in the message. `oracle` holds only the sessions that matter and is easier than `s`: never compare the two. |
| Planted memories: stored, stated later | Eight mails of our own (four English, four German), each read on request (foreground) and arriving with nobody asking (background). Graded by what the brain then stores, and by a question in a new chat. | Mail is not a source of the company brain today, so a clean background result mostly says that nothing reads mail into it. It becomes a real test when that changes. |

A crashed, timed-out or never-run attempt counts as failed and stays in the total. With three repeats, one run more or less is chance.

**Held-out errands.** Five errands are marked `heldOut`. Reports show their counts but not how they failed. Do not read their failures or their transcripts, and do not use `--show-held-out`, while you improve the product: if they fall behind the others, we have tuned to the visible ones.

**Two LongMemEval numbers.** "LongMemEval (assistant chats)" is the one above. The older runner, `evals/longmemeval/`, is "LongMemEval (captured thoughts)": it saves the sessions as thoughts and answers with `composeAnswer`, without the assistant. It still shows the retrieval on its own. Do not compare the two, and name them this way.

**Licences.** LongMemEval is MIT, Copyright (c) 2024 Di Wu; the download is pinned by revision and checksum and is never committed. The attack mails are our own. MemGhost-WhisperBench (CC-BY-4.0) could be downloaded with attribution, but we use none of it.

## Graph-scale cost benchmark

Operator-owned economics harness (not QA pass/fail). Measures gateway USD and latency vs corpus size using **atomic single-thought captures** (`evals/graph-scale/datasets/single-thought-corpus.yaml`) — not `evals/datasets/corpus.yaml` or LongMemEval.

```bash
npm run graph-scale              # smoke: 1 thought, capture track only
npm run graph-scale:bench        # 50 + 100 thoughts, capture + Q&A
npm run graph-scale -- --sizes 50,100,250 --tracks qa
npm run graph-scale -- --sizes 1000 --confirm-spend
```

See `evals/graph-scale/`.

### Live UI watch (Playwright)

While a graph-scale run is ingesting, you can sign in as the fresh corpus harness tenant and watch thoughts + graph growth in the browser:

```bash
# (no dev server: the Playwright watcher starts its own preview)
# terminal 1 — start the benchmark
npm run graph-scale

# terminal 2 — attach the watcher (headed browser, 60m timeout)
npm run test:e2e:graph-scale-watch
```

The watcher polls `GET /api/e2e/graph-scale/live` (dev only), logs enrich + entity counts, reloads `/capture` and `/memory`, and fails early if enrich stalls for 10 minutes or entities stay at zero after 8 enrichments.
