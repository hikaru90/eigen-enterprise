# Laws of UX

Every UI change is checked against these before it ships (owner, 2026-12-21). Source and longer
explanations: [lawsofux.com](https://lawsofux.com/). Definitions are summarized here in our own
words; the "here" lines say what each law means for eigenEnterprise screens.

## Perception: how people group what they see (Gestalt)

| Law | What it says | Here |
|---|---|---|
| **Proximity** | Things close together are read as one group. | Space between groups is larger than space inside a group. A button belongs to the row it sits nearest. |
| **Similarity** | Things that look alike are read as related. | Same kind of item = same look, same size, same position. Repeated rows line their parts up on shared edges; a ragged column reads as "these are different". |
| **Common region** | Things inside one boundary are read as one group. | A card holds exactly one thing. Its padding is even so the boundary reads as a frame, not a crop. |
| **Uniform connectedness** | Things visually connected (line, shared fill, frame) read as more related than loose ones. | Use a shared background or frame to tie text and its action together, never extra lines. |
| **Prägnanz** | People see the simplest form an image allows. | Fewer edges, fewer alignments. Every element should snap to an edge another element already uses. |

## Attention and memory

| Law | What it says | Here |
|---|---|---|
| **Von Restorff (isolation)** | The one item that differs is the one noticed and remembered. | One emphasized action per view. If every row has a dark button, none of them stands out. Don't rely on colour alone. |
| **Selective attention** | People only take in what serves their current goal. | Put the thing they came for first; secondary info grey and short. |
| **Serial position** | First and last items in a list are remembered best. | The most important item goes first (or last), never in the middle. |
| **Miller's law** | Working memory holds about 7 ± 2 items. | Chunk long lists; don't show 12 equal options. |
| **Working memory** | A small temporary store used while doing a task. | Don't make people carry info from one screen to the next; show it where it's needed. |
| **Chunking** | Information is easier to take in when grouped into meaningful pieces. | Group settings, steps and lists under short headings. |
| **Cognitive load** | The mental effort an interface demands. | Remove anything that doesn't help the current task. Inconsistent alignment and spacing add load. |
| **Zeigarnik effect** | Unfinished tasks stick in memory more than finished ones. | Show open set-up steps and progress; let people resume. |
| **Peak-end rule** | An experience is judged by its peak and its end. | Get the finish of a flow right (confirmation, what's next). |

## Decisions and action

| Law | What it says | Here |
|---|---|---|
| **Hick's law** | Decision time grows with the number and complexity of choices. | Few choices per step; highlight the recommended one. |
| **Choice overload** | Too many options overwhelm. | Defaults over settings; progressive disclosure. |
| **Fitts's law** | Time to hit a target depends on its size and distance. | Big enough targets (32px default buttons), enough space between them; the whole row can be the link. |
| **Goal-gradient effect** | Motivation rises as the goal gets closer. | Show how close set-up or a task is to done. |
| **Doherty threshold** | Productivity soars when the system answers within ~400 ms. | Respond instantly (optimistic UI, skeletons), never leave a click without feedback. |
| **Flow** | Full, energized focus on an activity. | Don't interrupt with modals or toasts that aren't needed. |

## Expectations

| Law | What it says | Here |
|---|---|---|
| **Jakob's law** | People expect your product to work like the ones they already use. | Use familiar patterns (shadcn components) before inventing new ones. |
| **Mental model** | People act on what they believe the system is. | Name things the way the user thinks of them, not by internals. |
| **Aesthetic-usability effect** | Good-looking design is perceived as easier to use, and hides small usability flaws. | Polish matters, but test real use; looks must not cover broken flows. |
| **Paradox of the active user** | People start using software right away and never read manuals. | Every screen explains itself; no "read the docs first". |
| **Tesler's law** | Every system has complexity that can't be removed, only moved. | Move it to the system (the assistant, defaults), not to the user. |
| **Postel's law** | Be liberal in what you accept, conservative in what you send. | Accept messy input (pasted text, many date formats); output clean, consistent data. |
| **Occam's razor** | Among equal options, prefer the one with fewest assumptions. | The simplest layout that does the job wins. |
| **Pareto principle** | ~80 % of effects come from ~20 % of causes. | Polish the screens people use most first. |
| **Parkinson's law** | A task expands to fill the time it's given. | Keep flows short; prefill so people finish fast. |
| **Cognitive bias** | Systematic errors in judgment shape decisions. | Don't exploit them (no dark patterns); design defaults that are good for the user. |

## Checklist before handing back any UI change

1. **Shared edges (Similarity, Prägnanz):** in a stack of the same kind of item, the text starts on
   one edge and the actions start on one edge. Different-width buttons don't make a ragged column.
2. **Even, concentric insets (Common region):** a card pads evenly; an action at its end sits as far
   from the side as from the top and bottom.
3. **One loud thing per view (Von Restorff, Hick):** one dark/accent button; the rest outline or ghost.
4. **Grouping by space (Proximity):** gaps inside a group < gaps between groups.
5. **Hierarchy (Selective attention):** the title outranks the line under it by weight, not only by
   colour; titles carry no trailing period.
