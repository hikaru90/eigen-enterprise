# Round 6 (2026-12-04): new wishes, owner decisions, streams

The owner asked to take the newest contributions from both boards and run them through like round 5 (plan, subagents, fix, commit, push, release). The board items are on cerberus; ee-one has no open wishes.

## Owner decisions (this conversation)

- **Drive uploads, top priority:** a folder upload still creates the folders but no files. Uploading a file and uploading a folder must not be two different things: drag files or folders (mixed) anywhere into the structure and everything inside goes up, folder by folder.
- Opper billing waits: Stripe isn't connected.
- Messages status card shown twice: the controls (online / do not disturb / share where I am) move to the **main sidebar**, out of the Messages module.
- `DB_POOL_MAX`: **raise to 20 now**. That's the default for every install, and cerberus gets it right away.
- Brain throughput: **faster, with a cap.** Several items run in parallel; a pass stops at the member AI budget or the provider rate limit.
- Duplicate people and companies: **automatic background dedupe.** A decision model merges a pair only when it's certain; unclear pairs go to "waiting for you".
- Gate branches `smarter-gate` and `t3/e2e-line-level-test-selection`: **finish and merge**, then delete both.

## Found while triaging

- Production 500s on GET `/m/email` and `/m/memory` (cerberus, on both 0.5.60 and 0.5.61): `getDb() was called outside an active request` in the root layout's `listAuthorLayersForUser`, reached through `loadEmbed` → `parent()`.
- cerberus installed 0.5.61 at 10:05. The last folder test was at 00:39 on 0.5.59, so the folder fix in 0.5.61 is untested on the box. The owner wants the upload path rebuilt either way.

## Board items (cerberus)

| id | wish | stream |
|---|---|---|
| 39774b9d | folders come up without files; files > 500 MB | X1 |
| f4e437f1 | xlsx won't open: `/[trash]/0000.dat has no content type` | X2 |
| b8ee8878 | real dark and light mode (sidebar and top bar are always black, content always light) | X4 |
| d43077fa | no Denglisch in the German nav (Nachrichten, Kalender, Ablage, Webseite, Zusammenfassung) | X5 |
| b62eee0d | Recap in the sidebar shows nothing: remove it there, show the recap on the dashboard | X6 |
| 10323d4d | "Wartet auf dich": check items off once handled | X6 |
| bbbecbe6 | mail refused (SES tenant) | waits for a real send from o.yan@ after 0.5.60+; no change |
| hub 41ad3156 | light mode switch on the dashboard | covered by X4 |

## Streams (worktrees, subagents on low)

| Stream | Scope |
|---|---|
| X1 drive-upload-unified | one upload path for files and folders, recursive, drag and drop anywhere, every file through the resumable sessions |
| X2 drive-xlsx-trash | open workbooks that carry `[trash]` parts or other parts without a content type |
| X3 db-request-context | root-layout `getDb()` outside a request via embed loads; `DB_POOL_MAX` default 20; incident runbook (step 13) |
| X4 theme | real light and dark mode across the chrome (sidebar, top bar) and content |
| X5 sidebar | German nav labels without Denglisch; presence controls in the main sidebar; Messages status card removed |
| X6 dashboard | recap on the dashboard (and out of the sidebar); "waiting for you" items can be checked off (registry tool) |
| X7 brain-throughput | parallel intake with a cap (budget and rate limit) |
| X8 brain-dedupe | background dedupe job: decision model merges or asks |
| X9 gate-branches | bring `smarter-gate` up to date, verify, ready to merge |

Then: merge, fix integration, `npm run push -- origin main`, tag a release, mark both boards.
