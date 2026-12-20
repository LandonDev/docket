# Projects, from your data: the screens — hand-off

Branch `r7-projects-screens` on origin, built on `origin/r7-projects-host` at 22385b89c (rebased after the host's pending, undo and LifeOS-out fixes). The last commit, `.handoff-pictures/`, holds the pictures: drop it before landing. Not landed.

## What changed (One Docket only; Classic and the phone are untouched)
- **features/projects/** (new): `store.ts` keeps each job's saved list (`work.projects.list`), read at mount, on link open, on window focus, when New thread in opens and after Apply, saved across launches; the press-only calls propose, apply and edit. `filing.ts`: `filer` (a thread's project by `projectOfRow`), `bandOf`, `homeRepo`, `applied`, `startOf`. `side.ts`: a project section's order and folds in this window's storage. `Review*.tsx` and `reviewRules.ts`: the sheet.
- **Side column** (`sidebar/scope.ts`, `Sidebar.tsx`, `ActivityLine.tsx`): once a list is applied, Needs you, then No project, then one section per project in the list's order; heading led by the home repo's image (an empty slot keeps the names on one edge when some projects have none); a row names only what its heading does not (a repo that is not the home, a workspace master's thread's project); paused and backlog behind one "N paused" line; done and archived under Show finished; either stands with the live ones while a thread of it works, is unread or open; six or more live sections open on running only. `column.ts` unchanged. Before Apply: exactly as today.
- **New thread in** (`footer/scopes.ts`, `ScopeMenu.tsx`, `chats.ts`): No project, then each live project with its image; tick on the thread's project. A project's draft goes to its own code row in the home repo (then `place` moves it to the job's home copy, unchanged), the repo's own draft when the home repo has no row of it, or its LifeOS mirror (made with `work.project.open` at the pick). The composer is not edited.
- **Review projects** opens from the workspace tab's menu ("Review projects…", held when the home is out of reach) and from Pages after the job's Projects page. One staged review before and after the first Apply: each edit (Rename, Merge into, Move out, Home repo, Archive or Restore) opens in a dialog and previews again; Apply writes once with the preview's revision; a stale list previews again and keeps his edits; Undo; discard confirm; "New in LifeOS on Apply" before Earlier (10 rows, then Show N more). Host fixes folded in: a pending project says "Still being made" with Check again and Stop making it… (archive with `savedRevision`, behind a confirm); `lifeosUnavailable` holds Apply with one line and Retry; Move out of a member with `undo` sends that member alone and says "Restores <name>".
- Docs: one-docket.md "A workspace read by project" and the New thread in paragraph; work-projects.md one paragraph; projects/README.md; one line in CLAUDE.md's One Docket entry (16.4 KB, under budget).

## Proved
- Tests written or touched, all green: projects/filing.test.ts, reviewRules.test.ts (18), ReviewProjects.dom.test.tsx (16); sidebar/scope.test.ts, Sidebar.projects.dom.test.tsx (7), Sidebar.dom.test.tsx, column.test.ts; footer/scopes.test.ts, footer.dom.test.tsx; pages/project.test.ts, Pages.dom.test.tsx; workspaceMenu/actions.dom.test.tsx; claudeMdBudget.
- Guards run on the tree: oneDocketFence, colour, typeScale, bones, redButton, clock, caseClash, dialog shape, busy label, space, lazy menu, scroller, focus, motion, page line, depth, darkHeld. impeccable's detector: clean on the sheet.
- Pictures (made-up names), 1440 and 390, dark and light: the column (Atlas: eleven projects over four repos, open, closed, with paused listed and finished shown; Harbour: twelve projects, one repo each; Kitchen: four with no repo; Orchard: nothing applied, by repo) and the sheet (proposed list with a merge, a no-repo, a Done and a pending project; Earlier with all three reasons; staged with Undo and a stale line; saved; read-only; loading bones; failed; empty; LifeOS out; Move out; Move out that restores; Stop confirm; Merge).

## Not proved
- Typecheck and guards row: left to landing (merge_branch).
- Nothing on his real data: no dev instance ran (the mini's dev server dies in work-kit), no proof-kit window.
- The "N paused" line cannot show from today's host: its states are active, done, archived and earlier. Built and tested against paused/backlog words.

## For the master to picture on his real data (box proof kit)
1. A job's side column before Apply (must match today's) and after Apply: headings, images, No project, a workspace master leading No project with its project threads named.
2. Review projects from the tab's menu and from Pages: the proposed list, Earlier, New in LifeOS on Apply, a merge then Move out, Apply, then the same sheet on the saved list.
3. New thread in after Apply: a project with a repo starting in its row; a no-repo project starting in its mirror.
4. A tab with six or more projects opening on running only.

## Contract notes (no host change made)
- No paused/backlog state on a workspace project; the column reads them if the host ever sends them.
- No "applied" flag: the window treats a list with any non-earlier project as applied.
- No push for the list: the window re-reads on focus and at its doors.
- No on-demand retry for a pending project: Check again only reads; the host retries once a minute.
- A project section's order and folds are this window's alone: the layout record's place keys are workspace keys. Syncing them needs a schema line.
- Nothing in the window calls `work.projects.create` yet (New project is not in this build).

## Decisions
- One staged review; edit and create get no caller in this build.
- Applied = a list holding a project that is not earlier.
- Project folds and order in window storage, not the synced layout.
- Paused/backlog read by word; done and archived under Show finished.
- A paused or finished project stands with the live ones while a thread of it works, is unread or open.
- Pending project: "Check again" (a re-read) and "Stop making it…" (archive with savedRevision, confirmed).
- `review.ts` renamed `reviewRules.ts`: it clashed with `Review.tsx` on the Mac's case-blind disk (caseClash guard).
- Repo line "Site, main" (DESIGN.md bans a middle dot between facts); Merge as a radio list; merge targets exclude pending projects.
- The sheet loads lazily at its doors.
