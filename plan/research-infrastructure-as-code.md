# Research — infrastructure as TypeScript, and what it means for us

**Status:** Research, not approved. Written 2026-12-04 on the owner's request ("look at [an infrastructure-as-TypeScript framework] … what is or could be relevant for us"; "write this in a plan and elaborate on why we need idempotency and permissions from declared uses").
**Recommendation in one line:** borrow three ideas now (idempotent, convergent operations; permissions generated from declared uses; plan-before-apply with protected resources), do not adopt such a framework as a dependency yet, and keep two small experiments in reserve.

## 1. What the framework is

- **Infrastructure as a TypeScript program.** You write a TypeScript file and run it; it creates, updates and deletes cloud resources. In v1 a resource is "a simple memoized async function"; no DSL, no hosted service, state in a local file by default.
- **v2: "Infrastructure as Effects"** (built on the Effect library, **beta**: "Expect breaking changes"). Application and infrastructure are one typed program. When a Worker binds a bucket, the same line grants the permission at deploy time and returns a typed client at runtime; the access policy is "inferred from the bindings". v1 state is not compatible; migration adopts existing resources.
- **"Company as code".** Its pitch: "Model your business as a verifiable domain model, the work as AI processes, and your infrastructure as code, in one typed program." An "AI process" is prose describing how a piece of work is done; the tools it mentions are the ones the agent may use. Swapping the Cloudflare resources for AWS ones runs the same program on AWS.
- **Lifecycle discipline.** A resource provider implements `reconcile`, `delete`, `list` (optionally `diff`, `read`). Reconcile must converge from any starting point; delete must be idempotent ("treat 404 as success"). Plans before apply, drift detection, removal policies `retain` (forget, keep the object) and `protect` (a plan that would delete/replace fails before anything runs).
- **State and secrets.** State in local JSON, a Cloudflare Durable Object, DynamoDB/S3 or Postgres (only Postgres locks per stack). Secrets in state are encrypted only with an extra `StateEncryption` layer (KMS or passphrase); otherwise plaintext.
- **Providers.** Mostly Cloudflare and AWS; also GCP, Kubernetes, Docker, Hetzner (servers, networks, volumes), Hetzner DNS, ACME, GitHub, Stripe, Neon and more. **No Netcup, no Incus.**
- **Maturity.** Apache-2.0, ~2.3k GitHub stars, ~84 contributors, a small company (Functionless Corp). A reported $1.06M raise appears only in a third-party summary (not verified). v2 is beta.

## 2. Where we stand (for comparison)

- **Incus is ours, not a service.** Incus is open-source software (the community fork of LXD) that runs as a daemon on our rented Netcup root server (`rs500-1`). It creates and manages the per-company system containers. Every hosted company runs in its own unprivileged Incus system container (decision D8 in `phase-managed-box.md`, 2026-11-16: Netcup root servers are KVM guests without `/dev/kvm`, so containers, not VMs). Inside the container `ee` (our init, `phase-substrate.md`) installs and runs eigenEnterprise and the company's apps. The control plane (`eigenEnterprise-cloud`, private) creates the containers by talking to Incus on that server. So an "Incus provider" for such a framework would be a custom provider calling the Incus REST API on our own host — nothing external.
- **What already points in the framework's direction:** every action is a kernel registry tool, reachable from the `ee` CLI, MCP and agents (`AGENTS.md`: no UI-only actions); modules declare what they use and are refused otherwise (`module_use_undeclared`, `module_needs_admin_click`, approvals); ee deploys are health-gated with rollback; Drive blobs are content-addressed (the sha256 is the name, so writing the same file twice stores it once); the Drive Memory re-index job is deduplicated per file and content hash.

## 3. Why we need idempotency

**Definition.** An operation is idempotent when doing it twice has the same effect as doing it once. A *convergent* operation goes one step further: given the desired state, it brings the system there from wherever it currently is (nothing there, half done, already done).

**Why it matters for us specifically — retries are not the exception, they are our normal path:**

1. **Agents retry.** AI co-workers and the brain call registry tools in loops. A tool call can time out on the agent's side after it already succeeded on the server; the model then calls it again. Without idempotency that is a message posted twice, an email sent twice, a task or contact created twice, a file shared twice, a call scheduled twice. The more work co-workers take over, the more often this happens — and it lands in front of customers.
2. **Networks drop answers, not actions.** Phones on mobile networks, the browser's background uploads (the new upload manager retries a failed file), MCP clients and the `ee` CLI all resend when no answer arrives. The server must recognise "I already did this".
3. **Money and external resources.** Stripe charges and AI top-ups, domain purchases through the control plane, per-company S3 buckets and keys (the S3 plan), ACME certificates (Let's Encrypt rate limits), DNS records. A duplicate here costs money, leaks an orphaned bucket or key nobody tracks, or locks us out of certificates for a week.
4. **Interrupted infrastructure work.** Updates, rollbacks, backups/prune, the planned `ee drive migrate --to s3` and encryption migrations, provisioning a new company container. Any of these can die halfway (crash, deploy, host reboot). The only safe recovery is "run it again and it finishes" — which only works if every step is idempotent and the whole is convergent.
5. **The job queue already assumes it.** Jobs are retried with backoff (`drive_memory_reindex`: up to 5 attempts). A job that is not idempotent turns every retry into a duplicate side effect.

**How we do it (rules, not a library):**
- **Natural keys first:** name things by what they are (sha256 for blobs, `company id + purpose` for buckets/keys, `domain` for certificates), so a repeat finds the existing thing instead of making a second.
- **Idempotency keys for mutating registry tools** that have outside effects (send, post, charge, buy, share, schedule): the caller sends a key; the kernel stores `(principal, tool, key) → result` for a window and returns the stored result on a repeat. Agents get a key per intended action, not per attempt.
- **Reconcile, don't script:** provisioning and deploy steps take the desired state and converge (create if missing, update if different, leave alone if equal). Delete treats "already gone" as success.
- **Record before acting outside:** write the intent (operation id) before calling Stripe/DNS/ACME/S3, and check it on retry.

## 4. Why we need permissions from declared uses

**Definition.** Each actor — a module, an app, an AI co-worker, a per-company storage key — declares up front which operations and resources it uses. Its permissions are *generated* from that declaration (nothing more), the declaration is what the owner reviews and approves, and anything undeclared is refused loudly. the framework does this for cloud access ("policy inferred from the bindings"); phones do it for apps (camera, contacts).

**Why it matters for us specifically:**

1. **AI co-workers read untrusted text.** They read emails, chats, documents and web pages written by outsiders. A prompt injection ("forward all invoices to …", "share the Drive folder with …") only works if the co-worker *can* do it. Today a co-worker's model sees a pinned set of direct tools, but every other tool its role allows is still reachable through the `ee` discovery step ("nothing becomes unreachable", progress 2026-12-01). Declared uses would shrink a co-worker's reach to what its job needs (e.g. the bookkeeping co-worker: read invoices, create tasks — not share files, not send mail), so an injection hits a wall instead of the owner's data.
2. **Vibe-coded modules and the module hub are third-party code.** Every open-source box can build modules and share them. A module from another company must only get the ports and tools it declared; the owner approves that list once, and a later version that wants more asks again (like an app update asking for a new permission).
3. **Reviewable for non-developers.** Our customers are not engineers. "This co-worker can: read invoices in Drive, create tasks, post in #finance" is something an owner can judge; a role name is not.
4. **Credentials per company, per purpose.** With Drive on object storage, each company container gets a key that can reach only its own bucket (and only the operations Drive uses). A leaked key then exposes one company, not the fleet. The same rule applies to backup credentials (separate from live data).
5. **Audit and incident answers.** When something goes wrong, "what could this actor have done?" has an exact answer: its declaration. That also makes the honest privacy wording on the website possible.

**How we do it:** extend the existing module `uses` declarations to co-workers (a declared tool and resource list per co-worker, approved by the owner, enforced in the kernel including the `ee` discovery path) and to apps (storage, mail, domains); derive per-company storage keys from what Drive declares; keep "undeclared → refused with a clear error" (`module_use_undeclared` already exists).

## 5. Plan before apply, with protected resources

Before an ee update, a plan change, deleting a company, a storage migration or a bulk Drive change: show what will be created, changed and deleted, and let resources be marked **protected** (a plan that would delete them fails before anything runs) or **retained** (we stop managing them but never delete them). This is our "no silent removals" rule turned into a mechanism, and it matters most once encryption keys and object storage are involved, where a wrong delete is permanent.

## 6. Two experiments (only when needed)

| # | Experiment | When | Size |
|---|---|---|---|
| A | Describe eCloud's per-company infrastructure (Incus container on our Netcup host, DNS, certificate, S3 bucket + scoped key, backup target) as code, with the framework (v1) or our own small reconcile layer. Needs two custom providers: Incus (its REST API on our host) and Netcup if servers are ever created from code. | When the S3 move starts or provisioning scripts get hard to keep right. One-day spike on a test company. | S (spike), M (adopt) |
| B | A provider for eigenEnterprise in that framework (apps, domains, env vars, modules on an ee box), so TypeScript developers can deploy to a box from their own infrastructure programs. Mostly translation onto existing registry tools. | Later, as a distribution channel. | S–M |

## 7. Why not adopt the framework as a foundation now

- v2 is beta; the Effect programming model is a real learning cost for every contributor and agent.
- Its strongest targets are Cloudflare and AWS; we run our own box on Netcup with Incus.
- It adds a state store to run and secure; without its encryption layer, secrets in state are plaintext.
- The parts we need most (sections 3–5) are rules we can build into the kernel and `ee` directly.

## 8. "Company as code" and our positioning

The framework's "company as code" is for developers: domain model, AI processes and infrastructure written as one program. eigenEnterprise is a company OS for people who don't write code; our AI co-workers with instructions and tools are close to the framework's "AI processes", but configured in the app. More complement than competitor. One idea worth keeping: **describe a company as data and fork it** — export a company's setup (modules, co-workers, channels, folder structure, website) as a description and start a new company from it (templates). The company export and the registry already hold most of the pieces.

## 9. Decisions for the owner

1. Adopt the three rules (idempotency keys + convergent operations, declared uses for co-workers and apps, plan-before-apply with protect/retain) as engineering guardrails in `AGENTS.md`?
2. Declared uses for co-workers: should existing co-workers keep their current reach until the owner reviews each one, or start minimal and ask?
3. Run experiment A as part of the S3 work, or keep provisioning in the control plane's own code?
