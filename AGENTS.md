# eigenEnterprise — Agent Working Agreement

**The website is the company.** eigenEnterprise is an AI-native company OS: SvelteKit + Postgres (pgvector + Apache AGE), single-tenant per company, Apache-2.0. Customer zero: Kindred Digital Labs.

**Start here:** [`docs/agents/README.md`](docs/agents/README.md) (orientation for agents), then [`docs/developers/architecture.md`](docs/developers/architecture.md) and [`docs/developers/building-a-feature.md`](docs/developers/building-a-feature.md). The full documentation index is [`docs/README.md`](docs/README.md). Where those pages and this file disagree, this file wins.

## Orchestrator model (how agents work here)

- The **main agent is the orchestrator**. It owns the plan in `plan/`, decomposes work, and **delegates to subagents** (Task tool) for research, exploration, and scoped implementation.
- **Parallel work happens in git worktrees**, one workstream per branch (`git worktree add .claude/worktrees/<stream> -b <stream>`, never in the parent directory). Workstreams touch disjoint file sets by design. The orchestrator reviews, merges into `main`, and prunes the worktree.
- The orchestrator never does what a subagent could do in parallel; it integrates, decides, and keeps `main` green.
- **Every agent edits only within its workstream scope.** Cross-cutting changes go back to the orchestrator.

## Progress documentation (non-negotiable)

- **`plan/` is private and not part of this repo (owner, 2026-12-14).** It is its own private repo, `hikaru90/eigen-enterprise-plan`, checked out as `eigenEnterprise-plan` next to the main checkout; the main checkout links it as `plan/` (gitignored). A worktree has no `plan/`: use `"$(git worktree list | head -1 | cut -d' ' -f1)/plan/"`, and commit and push plan changes in that repo. Never copy plan content into this repo (README, docs, code comments that quote it).
- `plan/` is the source of truth: approved phase plans (`plan/phase-*.md`) and **`plan/progress.md`**.
- After every completed milestone (and before ending a session), update `plan/progress.md`: what shipped, commit refs, what broke, decisions taken, what's next.
- Decisions with architecture impact get a line in `plan/progress.md` (decision log section) — no silent choices.

## No dev server; the local box is for looking, not developing

- There is **no dev server** (owner, 2026-10-23). Do not add a `dev` script or run `vite dev`. The app only runs in its production shape: systemd + Caddy + `ee`.
- "Shipped" means committed and pushed to GitHub (`npm run push -- origin main`); it reaches boxes with the next release.
- **The owner looks at UI work on the local box `https://os.ee.localhost` (owner, 2026-12-21).** After pushing UI work, run `npm run box` — the only way to update it: newest GitHub `main` + every official module whose `main` is ahead of its pin, built and installed in one go (it takes over from any other session's install), then signed-in screenshots to look at before handing back. Never install a hand-built or partial state there.
- Develop against tests: unit (`npm run test:unit`) and component (`npm run test:components`, real Svelte in a real browser). Browser e2e (`npm run test:e2e`) starts its own throwaway harness — Vite in dev mode on :4173 (the sign-in-code harness routes exist only there) + the mock gateway on :5199 — and Playwright stops both when the run ends. It never reuses a running server; nothing stays running.
- The compose Postgres (`npm run db:up`, :5433) is the test database only.
- **Release in batches (owner, 2026-12-01):** every `v*` tag runs the release gate (upgrade rehearsal + browser e2e). Tag when a batch of owner-visible work is ready, not per feature or per fix; follow-up fixes land on `main` and ride the next tag. A failed release gate is fixed and re-run on the fix (only the e2e files that failed, plus what the fix touches, run again — `scripts/test-cache/README.md`), never answered with a new version.
- **Every release writes its changelog (owner, 2026-12-17):** the release commit adds an entry for the new version to `src/lib/changelog.ts` — plain words for the people using the app (what they can now do or will notice, module updates included; no tool names or internals). After the upgrade everyone sees it in the bell and on What's new (`/whats-new`, `kernel.whats_new`); `changelog.spec.ts` fails the release gate without it.

## Engineering guardrails (carried from eigen — still binding)

- **Drizzle migrations:** every schema change needs BOTH `drizzle/NNNN_name.sql` AND a journal entry in `drizzle/meta/_journal.json` (idx sequential, tag = filename without `.sql`), plus schema update in `src/lib/server/db/`. `scripts/migrate.mjs` fails fast on mismatch. Migrations only add (expand/contract, `npm run lint:migrations` in the gate): a drop/rename/retype/SET NOT NULL goes one release later in a file whose first line is `-- ee:contract` (it moves the downgrade floor); each file runs in its own transaction unless its first line is `-- ee:no-transaction` (only CREATE/DROP INDEX CONCURRENTLY, REINDEX CONCURRENTLY, ALTER TYPE … ADD VALUE).
- **TDD:** tests first for features/fixes (vitest unit; Playwright headed for e2e). No weakening assertions to green a build — fix root causes, never work around them.
- **No fallbacks / no silent degradation:** no `|| 'localhost'` default envs, no bypass paths, no temporary shims. Fail loud with explicit errors.
- **No silent removals:** removing or replacing working functionality (a workflow, an option, a page, a tool) is announced to the owner BEFORE it ships — in the session summary and `plan/progress.md`. Regressions of working flows are treated as bugs, not refactor side effects.
- **No string heuristics for meaning:** never regex/keyword/substring logic to decide semantic anything (classification, routing, entity typing). Always a model + ontology + schema. Post-model code may only parse/validate/persist.
- **Decision shape picks the engine (owner maxim, 2026-11-20):** an answer from a closed set (yes/no, category, band, visibility, observation vs judgment, one of N) is a **decision-model (Clef, formerly Jev)** question; new text is the LLM's job, and the LLM then only writes, never also decides; vectors → embedding model; structure → no model. Mixed steps are split. See `plan/phase-company-brain.md` §5.
- **No UI-only actions — TOP PRIORITY (owner, 2026-11-23):** the `ee` CLI must reach everything the app can do, and so the agent too. Everything clickable is a kernel registry action first (so CLI + MCP + the agent get it), and every read a person can do has a read tool; the UI is a client of the registry. A UI-only action (`debt` in `src/lib/kernel/ui-parity.ts`) is a bug, not backlog: new features ship their tool in the same change, and clearing debt beats new features.
- **Observation, not judgment:** what the brain shares about a person is what a camera could have observed ("emailed Acme 5×"), never an evaluation ("only emailed 5 people").
- **The kit — shadcn for everything (owner, 2026-12-21):** every control, chip, heading, text, icon and avatar is a kit component at a kit size (`docs/design-system.md` › The kit): Button default|xs|icon|icon-xs, Badge, PillTabs, Heading/Text, UserAvatar sm|default|lg|xl, Item, Empty. No size/padding/text classes on them, no hand-built lookalikes, every row `flex items-center`. `node contracts/sdk/kit-rules/cli.ts src` (modules: `npm run check:kit`) must report zero.
- **Svelte:** no `$effect` for control flow — explicit events, handlers, `onMount`. `$derived` for pure view state is fine.
- **LLM middleware:** all model calls go through the gateway (`src/lib/server/llm/`) — never direct provider calls. Cost tracking stays attached.
- **Secrets:** never commit; never log raw credentials (redact `*key`, `*token`, `*secret`, `password`).

## Commands

| Task | Command |
|---|---|
| Push (no gate; GitHub Actions runs no tests) | `npm run push -- origin main` |
| Release (the only test gate: local CI gate + upgrade rehearsal + e2e, owner 2026-12-09) | `npm run push -- origin main vX.Y.Z` |
| Unit tests | `npm run test:unit` (`npm test` also runs e2e) |
| Coverage | `npm run test:coverage` |
| Typecheck | `npm run check` |
| Lint | `npm run lint` |
| Test DB | `npm run db:up` |
| E2E (throwaway harness) | `npm run test:e2e` |
| Migrations (test DB) | `npm run db:migrate` |
| Wishes round | `node scripts/wishes.mjs list`; once pushed: `set <id> in_progress --commit HEAD` (Cloud marks it shipped with the first release that contains it) |

## Repo map

- `plan/` — plans + progress (this governs everything; private, see Progress documentation). The generated UI-parity debt list moved out of it to `src/lib/kernel/parity-debt.md`: a branch that still edits `plan/parity-debt.md` regenerates the new file with the ui-parity spec instead.
- `src/lib/kernel/` — action registry, principals, events, modules, vcs, approvals, admin tools
- `src/cli/` — `ee` CLI: thin dispatcher over kernel registry tools (agents' native hands, no MCP hop)
- `src/lib/server/` — existing eigen services being promoted into modules (memory, owlery client, llm, job-queue, mcp)
- `src/lib/core-modules/` — modules compiled into the core (assistant, chat-gateway, company-modules, email, members, memory, orchestrator)
- `modules/` — static wiring of the core modules (`index.ts`) and boundary specs; **no module source**. Official modules live in their own repos (`hikaru90/ee-mod-<id>`), pinned in `modules.lock.json`
- `contracts/` — the versioned module contract (core-api) and the SDK modules build against
- `drizzle/` — SQL migrations + journal (see guardrails)
- `ee/` — the company's init (plan/phase-substrate.md): one bundled binary under systemd that installs and runs eigenEnterprise and apps on a server; `ee/e2e/` holds the local systemd test box + browser journey

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- For any AWS task or question — building, configuring, migrating, debugging, or operating a service, writing SDK code, authoring CDK/CloudFormation, or answering how a service works — first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Do this even when you believe you know the answer: skills carry current service behavior that your training may not. Prefer the skill's guidance over general knowledge. Skip it only for work that does not involve AWS.

### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion
<!-- END AWS Agent Toolkit rules -->
