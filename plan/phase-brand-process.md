# Phase: Brand process — how any company on eigenEnterprise builds its brand guideline

**Status:** PROPOSED (2026-12-09), fourth version. Replaces the third version, which shipped in v0.5.72 as a 21-step form.
**Owner direction (2026-12-09):** the shipped form "is a joke. Nothing is explained, nothing entices the user to really think deeply about what they want to do, who they want to be, what their voice should be." The brand-strategy workbook (a private copy is in `docs/secret/branding/`, transcribed to `brand-strategy.md`) "is a well-defined process and also structured in that way on purpose". ALL of it goes into the module, and its pages go in visually, not as text fields alone. The parts the third version cut (archetypes, category, the long vision, …) "are the most important thing of it all".
**Owner direction (2026-12-08, still binding):** one process for every company that is onboarded, not based on eigenEnterprise's own brand. One person decides. "Branding is not looks."
**Out of scope for this version (owner, 2026-12-09):** making the guideline the one source that social, material, email, co-workers and the assistant read. That comes later.

## 1. The idea

The workbook is the spine. Its three pillars and nine parts are fixed, in its order:

| Brand Core | Brand Positioning | Brand Persona |
| --- | --- | --- |
| 1 Purpose | 4 Audience | 7 Personality |
| 2 Vision | 5 Market | 8 Voice |
| 3 Values | 6 Goals | 9 Tagline |

Every workbook page becomes one screen, and the screen looks like the page: the golden circle is a golden circle you write into, the archetype wheel is a wheel you circle on, the market is a map you place competitors on. The 3×3 framework is the home of Company → Brand and fills up as the company works through it.

Our own additions stay around the spine, never instead of a workbook part: Start before it; Proof inside Positioning; the canvas check after it; then the look (Show) and the use (Use).

## 2. How every screen works

Each screen has the same five layers, top to bottom:

1. **Where you are:** pillar, step number, title and a time hint ("≈ 5 min"), with the 3×3 framework as a small map. Done parts are filled.
2. **Why this matters:** two or three sentences on what this part does for the brand and what goes wrong without it.
3. **How to think about it:** three to five questions that make people think before they write, e.g. for Contribution: "What do you do for people that they could not easily do alone? Which verb would a customer use for it?"
4. **The page:** the workbook's diagram is the input. What a person writes or circles lands where it would on paper. "Show an example" fills the diagram with a worked example from one of three companies (§5), greyed, which disappears as soon as you type.
5. **The result:** for statement pages, the sentence frame with its blanks filled from the earlier pages; draft suggestions; the check; Decide.

### Placeholders, guidance and feedback (owner, 2026-12-09)

"Think of what somebody could input there in the fields and find sensible placeholders that explain what the intended purpose of the slide is and of the question, and really provide the user with really helpful feedback and guidance."

- **Every field has a placeholder that does a job.** It says what belongs there and in which shape, as a half-started answer, never "Enter text". Contribution: "a verb for what you do for people, e.g. take the phone off their desk". 5 years: "what a visitor would see in five years: how many customers, where, known for what". A field whose answer depends on an earlier one names it: "You circled Curiosity. What does curiosity look like at your company on a normal Tuesday?"
- **For each field we wrote down what people typically type there, and where that goes wrong.** For example: a contribution that is a product ("an app"), a vision that is a feeling ("a better world"), values everybody has ("quality"), an audience that is a market ("SMEs"), a tagline that is a description. Each typical mistake gets a short, concrete tip written by us. When the decision model says an answer is `generic`, `vague`, `several`, `inward` or `off_question`, the tip for that step and that verdict is shown. There is no generic "could be better".
- **Live guidance without a model:** counts and limits ("2 of 3–5 values", "circle up to 3"), what is still missing for the statement ("the so that is still empty"), and the earlier answers that feed this screen, shown where they are used.
- **On request, "show me how":** the language model writes a sharpened version of the person's own answer, taking the tip into account. The person keeps it or not.
- Placeholders, tips and examples are written for all three example companies and in English and German, like the rest of the content.

## 2a. The Touchpoints tab (owner, 2026-12-09)

"Extract meaningful information from what they fill out … make a new tab that is named touch points … really see what all the touch points are for the company with the customer, and really make it a map: connected dots or a point cloud."

**What it is.** A new tab in Company → Brand, beside Guideline, Style, Material, Social and Extract. It shows every place where a customer meets the company, as a map, built from what the company wrote in the guideline. It needs no extra typing. Without any guideline answers it shows how the map will fill and links to the first step.

**Where the dots come from**, each with the place it came from:

| Source in the guideline | Becomes |
| --- | --- |
| 6.2 circled channels | One dot per channel |
| 6.1 awareness goals on the impact × effort chart | Dot size and how important it is |
| Use → Touchpoints rows (where, today: fits / needs work / missing, who changes it) | One dot per row, with its state and owner |
| Show → real-world check (what the look was tried on) | Marks those dots as tested with the look |
| Mentions in any answer, e.g. "Messe" in the vision or "Lerninhalte & Übungen" under WHAT | Found dots, shown dashed until the person adds them or marks them "not ours" |

**How it looks.** The company sits in the middle. Around it are five stages of the customer's way: discover, consider, buy, use, stay and recommend. Each touchpoint is a dot in its stage, and dots in the customer's order are connected, so one customer's path reads as a line through the cloud. The colour of a dot says its state (fits, needs work, missing, not checked yet); coral is kept for "needs work". Selecting a dot shows where it came from, which parts of the guideline rule it (voice and tagline for anything written, the look for anything seen), its state and who looks after it. The look follows the app's neutral stages with small marks, no colour tiles.

**Models.** All of it is closed questions, so the decision model answers them and no language model is used:
- which touchpoint kinds an answer mentions, from a fixed list of kinds (the same pattern as `guide_value`);
- which stage a touchpoint the company typed belongs to (one of five).

**Tools.** `brand.touchpoints_get` returns the map: dots, stages, links and sources. `brand.touchpoint_add`, `brand.touchpoint_update` and `brand.touchpoint_dismiss` add a found dot, change one and mark one "not ours". They write the same Use → Touchpoints rows, so the guideline step and the map are one list.

## 3. The screens

Pages in brackets are the workbook pages. ★ = a statement that goes into the framework and is decided. ○ = a thinking page whose answers feed the statement and are kept, but are not decided on their own.

**Start** (ours, kept): company name, what you already have (new / grown / documented), which example company to show, who decides. Then the **framework overview** [1].

**Brand Core**

| # | Screen | Page shown as | Input |
| --- | --- | --- | --- |
| 1.1 ○ | Find the purpose behind what you do [2] | Golden circle WHAT / HOW / WHY, with Contribution and Impact beside it | Text in each ring; contributions as lines; impact as text. What people say about you today (ours, from "Us") sits under WHAT. |
| 1.2 ○ | Causes to support [3] | Grid of the 17 UN Sustainable Development Goals | Circle up to 3 |
| 1.3 ○ | Action verbs [4] | Six columns from Knowledge to Create | Circle verbs; circled verbs are offered for the contribution blank |
| 1.4 ★ | Purpose statement [5] | "To ___, so that ___." | Blanks filled from 1.1 and 1.3 |
| 2.1 ○ | Brand vision [6] | Timeline Now → 5 → 10 → 15 years, Aspiration and Ideal below | Text per point in time |
| 2.2 ★ | Vision statement [7] | "A ___." (ideal) or "To be ___ of ___." (aspiration, **category**) | Pick a frame; blanks prefilled from 2.1 |
| 3.1 ○ | Experiences and feelings [8] | 2×2: negative / positive × experiences / feelings | Lists in each cell |
| 3.2 ○ | Core values [10] | The full value list | Circle; add your own |
| 3.3 ★ | Top brand values [9] | 3–5 rows: value, what it stands for, what it costs us (ours, optional) | Circled values offered first |

**Brand Positioning**

| # | Screen | Page shown as | Input |
| --- | --- | --- | --- |
| 4.1 ★ | Target audience [11] | Cross around the main customer: Goals, Problems, Impact, Desires | Main customer in the centre (ours: "We could name 20 people like this"); a list in each arm |
| 5.1 ○ | Sample extremes [14] | The list of extremes | Circle the two that matter most to your customer; they become the map's axes |
| 5.2 ○ | Market analysis [12] | Two-axis map, Extremes, Difference, Benefit | Name both axes; place up to 12 competitors and alternatives, including "doing nothing"; difference and benefit as text. What everyone has to offer (ours) beside it. |
| 5.3 ★ | Positioning statement [13] | "We help ___ who ___ to achieve ___, unlike ___ our solution ___." | Prefilled from 4.1 and 5.2 |
| 5.4 ★ | Proof (ours, kept) | Up to 3 proofs | Why anyone should believe 5.3 |
| 6.1 ★ | Awareness goals [15] | Goal list and an impact × effort chart | Write goals, drag each onto the chart |
| 6.2 ○ | Channels [16] | The channel list | Circle; circled channels can be placed on the 6.1 chart |

**Brand Persona**

| # | Screen | Page shown as | Input |
| --- | --- | --- | --- |
| 7.1 ○ | Brand personality [17] | Archetype wheel: 12 archetypes in 4 desires, with core desire | Circle one main archetype and up to two more |
| 7.2 ○ | Drive and fear [18] | Drive and fear of all 12 | The circled ones are marked; nothing to type |
| 7.3 ★ | Attitudes [19] | "We love ___ because ___." / "We hate ___ because ___." | Archetypal mix sentence ("We are mostly …, with …") plus at least one love and one hate |
| 8.1 ○ | Brand voice [20] | Four scales, 11 positions each, one example company at each end | Drag a dot per scale |
| 8.2 ○ | Tone of voice words [22] | The descriptor list | Circle |
| 8.3 ★ | Project your tone of voice [21] | "We are ___, but we're not ___." | At least two rows; circled words offered. Words we use and avoid and one real text before and after (ours) below it. |
| 9.1 ○ | Mind map [23] | Mind map with the company name in the middle | Add words and branches; words from purpose, values, archetypes and voice are offered as starting branches |
| 9.2 ★ | Tagline [24] | Five columns: Imperative, Descriptive, Superlative, Provocative, Specific | Write candidates per type; pick one; "us in two sentences" (ours) below |

**Check: the framework** [1] (ours, the canvas check). The 3×3 framework filled with the nine decided statements. The fit questions between parts, readers from the audience, and the decider approves it. Then **Show** (idea, elements, rules, real-world check) and **Use** (touchpoints, introduce, care), unchanged from the third version.

**Order.** Workbook order, with one change: a reference list comes before the page it feeds (core values 10 before top values 9; extremes 14 before the market map 12; tone words 22 before 21). On paper you flip back; on a screen the choice has to be there first.

## 4. Models and tools

- **Language model:** writes drafts of the ★ statements from what the company wrote on the ○ pages. It never decides.
- **Decision model (Jev):** checks each ★ statement against its "good when" test, as today. New closed-set suggestions in the existing `guide_value` pattern: which archetypes, which causes and which tone words fit what the company wrote. These are suggestions to circle, never circled for the person.
- **Tools:** every screen writes through `brand.guide_save` and reads through `brand.guide_get`, so the CLI and the agent can do everything the page does. `brand.guide_get` also returns the circled items, the map placements and the mind map, which the third version left out.

## 5. Content

- **Our own words.** Every question, explanation and frame is written by us, in English and German. The workbook's printed text and its examples are not copied in.
- **General lists stay as they are:** the 17 UN goals, the action verbs (Bloom's levels), the value list, the extremes, the channels, the twelve archetypes with drive and fear (credited to Margaret Mark and Carol S. Pearson), the voice scales and the tone words.
- **No third-party brand marks or slogans.** Wherever the workbook shows a famous logo or tagline, the screen shows our three example companies: booking software for physio practices, a joinery that builds kitchens, and advisers for handing over family firms. Each screen has a worked example for each of them.

## 6. What happens to the shipped version

- **Stays, moved into the spine:** Start, Us (now under WHAT in 1.1), Customers (now the centre of 4.1), Market alternatives (now the map in 5.2, no longer capped at 5), Difference and Expected (5.2), Proof (5.4), Personality's "but not" (now 8.3), Voice scales (8.1, 6 → 11 positions), words we use and avoid and the rewrites (8.3), taglines and "us in two sentences" (9.2), the canvas check, Show and Use.
- **Changes meaning:** the canvas boxes become the workbook's nine parts. Difference and Proof show inside the Market box.
- **Saved answers:** existing answers keep their field ids where the meaning stays. Where a field moves, it is mapped once when the guideline is read. Nothing is dropped.

## 7. Research and routes (from the third version, still valid)

The order Core → Positioning → Persona and "words before look" match Wheeler, Esch, Neumeier and the sources in the third version. The three routes stay: **new** (every screen from scratch), **grown** (a "what we have today" box with keep / sharpen / replace on each ★ statement) and **documented** (the same box, and the gaps are shown first).

## 8. Decisions

| # | Decision | Status |
| --- | --- | --- |
| BP1 | One person decides; others give input. | Owner, 2026-12-08 |
| BP2 | The look cannot come first. | Owner, 2026-12-08 |
| BP3 | The process is general. No step, example or rule comes from eigenEnterprise's own brand. | Owner, 2026-12-08 |
| BP10 | The workbook is the spine: all nine parts and all their pages, in its order, shown as the pages. Additions sit around it. Replaces BP4 and BP5. | Owner, 2026-12-09 |
| BP11 | Every screen explains why the part matters and asks questions that make people think before they write. | Owner, 2026-12-09 |
| BP12 | Goals is back as part 6. The third version's "Goals leaves, Proof takes its place" is reversed; Proof stays, inside Positioning. | Owner, 2026-12-09 |
| BP15 | Every field has a placeholder that explains what belongs there, and every step has a tip for each typical mistake and each verdict (§2). | Owner, 2026-12-09 |
| BP16 | A Touchpoints tab shows every touchpoint as a map built from the guideline, through the decision model, with its own tools (§2a). | Owner, 2026-12-09 |
| BP13 | Reference lists come before the page they feed (§3, Order). | Proposed |
| BP14 | Our own wording and examples; general lists as they are; no third-party brand marks or slogans (§5). | Proposed |
| BP6 | The language model writes drafts; only the decider decides. | Proposed |
| BP8 | Embedding model finds, Jev answers the closed questions, the language model writes drafts, no model for limits and order. Every action is a `brand.*` tool first. | Proposed (`AGENTS.md`) |
| BP9 | Retire the style catalogue and its picker. | Proposed, needs the owner's yes; not part of this version |

## 9. Build

1. **Brand Core** (1.1–3.3, the framework home and Start) end to end, with explanations, examples and the new diagram inputs. The owner looks at it running before anything else is built or tested.
2. **Brand Positioning** (4.1–6.2) in the same pattern.
3. **Brand Persona** (7.1–9.2).
4. The framework check, `brand.guide_get` with everything, the closed-set suggestions.
5. The Touchpoints tab (§2a).
6. Tests and release.

Each part comes with its placeholders, tips and examples (§2), not after.

**Out of scope:** the guideline as the source for social, material, email, co-workers and the assistant (later, owner); trademark checks; several brands per company; campaign planning.
