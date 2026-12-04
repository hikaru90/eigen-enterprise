# GitHub in Drive — one folder per branch, each one previewable

Owner ask (2026-11-23): "branches on the drive github integration don't show up" → "per branch
with an option to serve each branch for preview".

Today a synced repo copies only its default branch into Drive (`GitHub/<owner>/<repo>/main/`);
the other branches are rows in `Branches.md`. This adds a read-only folder per branch next to
`main/`, and every such folder can be previewed with the Drive app runner that already exists
(`drive.app_run`, plan/phase-drive-app-preview.md).

## Layout

```
GitHub / <owner> / <repo> /
  Overview.md · Branches.md · Pull requests.md · Activity.md
  main/                       default branch (key repo:<id>/tree, unchanged)
  landing-page-conversion/    NEW: one folder per mirrored branch (key repo:<id>/branch/<urlencoded name>)
```

## Decisions (owner may veto; logged in progress.md)

1. **Which branches:** every non-default branch with a commit in the last 90 days (the "quiet"
   line Branches.md already draws), newest first, at most **10** (`MAX_BRANCH_TREES`). A
   branch that goes quiet, is deleted or falls out of the 10 loses its folder at the next sync.
2. **Same copy rule as the default branch:** the repo's copy mode (all files / docs only) and the
   same limits (`FILE_LIMITS`), per branch.
3. **Storage:** Drive keeps file bytes once per sha256, so a branch that shares most files with
   `main` costs rows, not disk. A branch's first copy reads its tarball (one request).
4. **Folder names:** the branch name with `/` → `-` (as `main/` today). A name that would clash
   with the default branch's folder, a generated page, or an earlier branch (by name order) is not
   mirrored; Branches.md says so.
5. **Keys:** `repo:<id>/branch/<encodeURIComponent(branch)>` — no `/` inside the branch part, so
   `feat` and `feat/x` never share a key prefix.
6. **File rows:** `repo_source_files` gains `branch` (`''` = the default branch's tree), part of
   the primary key. Existing rows are the default tree: nothing is refetched.
7. **Preview = the existing Drive runner.** A branch folder is an ordinary read-only Drive folder,
   so Drive's Run (UI) and `drive.app_run` (CLI, MCP, agent) work on it; the preview id is derived
   from the folder id, so each branch keeps its own `https://<id>.preview.<host>/`. One preview
   per box stays the rule. No new serving path, no deploy key, no secrets.
8. **Reads for the agent:** `repos.list` returns each repo's branch folders (branch → Drive
   folder id), so `ee` / the agent can go straight to `drive.app_run`.

## Not in this change

- Running more than one preview at a time (an ee limit, plan/phase-drive-app-preview.md).
- Choosing which branches to mirror per repo (the 90-day / 10 rule is the only rule for now).
