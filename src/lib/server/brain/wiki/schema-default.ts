/**
 * The seeded conventions page (brain_wiki_schema version 1; plan/phase-brain-wiki.md §3.2): what
 * every compile reads before it writes. Admins replace it with brain.wiki_schema_set. Page kinds
 * themselves are a closed set in code (./types.ts): the decision kinds choosing among them are
 * frozen, so the schema can describe kinds but never add one.
 */
export const DEFAULT_WIKI_SCHEMA = `# Company wiki — conventions

The company wiki is the brain's compiled overview of the whole company. Only the brain reads it;
people correct it by telling the assistant. Everything on a page can be quoted to every colleague,
so only content shared with the whole company feeds it.

## Page kinds

- **company** — the one overview page (slug \`company\`): what the company does, its customers,
  products and current projects, each linked.
- **project** — one piece of work with a goal: goal, scope, owner, status, decisions, links.
- **outcome** — a decision or a result: what was decided or achieved, when, by whom, why.
- **stakeholder** — a customer, partner, investor or supplier: who they are, what we do with them.
- **topic** — a theme or line of thought the company keeps returning to.
- **product** — something the company offers: what it is, for whom, pricing, status.
- **role** — a position (built by code from the org chart): its holders and accountabilities.
- **person** — stable profile facts only (built by code from the person's own profile).
- **source** — a summary of one substantial document.
- **glossary** — a company term and what it means here.

## Section templates

- project: Overview · Goal · Owner · Status · Decisions · Related
- outcome: Decision · Context · Consequences
- stakeholder: Overview · Relationship · Projects · Open points
- topic: Summary · Positions · Related
- product: Overview · Audience · Pricing · Status
- source: Summary · Key points · Related
- glossary: Definition · Usage
- company: What we do · Customers · Products · Projects

A page uses the sections that have content; it never keeps an empty section.

## Links

Link another page as \`[[slug]]\`, e.g. \`[[project/website-relaunch]]\`. Link only pages that exist.
Slugs are \`<kind>/<name>\` in lower-case words joined by dashes; the overview is \`company\`.

## Citations

Every section ends with its sources: \`Sources: [^<source id>] …\`. Write only what the cited
sources say. When a newer source contradicts a claim, keep the claim marked *superseded* (with the
newer fact) or *disputed* (both versions), as decided before the write.

## People

The wiki tracks the work, not the people doing it. People appear only as owners and role holders
("Owner: [[person/martin]]"). Never write what a person did, how much, or how well; never a page
or section that collects one person's activity. Person and role pages are written by code only.
`
