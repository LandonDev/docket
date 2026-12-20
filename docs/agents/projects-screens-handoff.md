# Projects, from your data: the screens — hand-off

Branch `r7-projects-screens` on origin, built on `origin/r7-projects-host` at d121c8abc. The last commit holds this file and `.handoff-pictures/`: drop it before landing (this file is no docs/agents entry of CLAUDE.md, so the index guard fails until it goes). Not landed.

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

## Round two (after the 7/10 council)
MUST:
1. Finished projects have their own line, "1 finished", after "N paused", each line before the projects it lists; shown with Show finished threads (Sidebar.projects.dom.test.tsx: "puts the finished projects behind a line of their own…", "shows the finished line even with nothing paused…").
2. Move out: a member with `undo` is a restore of its own, the other boxes wait with one muted line; ticking a plain member holds the merged ones; nothing he ticks is dropped (reviewRules.test.ts, ReviewProjects.dom.test.tsx).
3. "New in LifeOS" on each project row Apply makes, under the count; the trailing section is gone.
4. Undo names the last edit ("Undo merge").
SHOULD, all done: a live project with no threads keeps its heading, shut, name alone; the fold rule counts the live sections drawn with threads (a tab by repo counts as before); edit dialogs dim the sheet with the kit's own overlay; a failed first read shows Close alone; "LifeOS isn't answering." plus Retry; one wording, "This workspace is out of reach."; New thread in shows the project it is going to, busy, while its mirror is made; the column holds its bones on a job's first read on a new computer; thread counts are one tabular column under "Threads". New picture: the footer's New thread in menu.
Not done: the Stop and Discard confirms over the sheet are still undimmed: the kit's ConfirmDialog draws no overlay when nested in a dialog, and the fix is in components/ui, shared with Classic, outside this build.

## Names for the build stacking on this (A8)
No export renamed or removed. Added: `useProjects` (projects/store.ts) now answers `reading` beside `list` and `state`; `resetProjectsForTest`; `heldMembers` and `undoWords` (reviewRules.ts); an optional `lastEdit` prop on `ReviewSheet`. `pick` (footer/ScopeMenu.tsx) answers a promise while a mirror is made. `moveOutEdit` keeps its name but restores only when a member with `undo` is ticked alone. Note: this `useProjects(job)` is not lib/tcserver/workspaces.ts's `useProjects()`.

## Known gaps, for the joining pass and the host
- Folds and order of a project section stay per window; the joining pass makes the synced layout record name a project section.
- The host has no way to bring an "Earlier" row back into the list.
- The host has no way to mark a project done.

## Typecheck on the tip
The renderer (tsconfig.web.json) and both Swift contract checks are clean on this branch. The main process (tsconfig.node.json) has one error, in the host's `src/main/server/work/projects/proposal.ts:65` (a `{kind, ref}` passed where a whole `ProjectMember` is needed), from r7-projects-host at d121c8abc; this branch changes nothing under src/main. On this mini the checks ran one at a time inside the two-slot lock: `bun run typecheck` runs both tsc at once and passed the 8 GiB cap per command.

## Round three (after the 8/10 second look)
- MUST: a project heading with no rows shows only when the project has no threads at all (`groups.get(name)` empty before Show finished filters). A project whose threads are all finished is hidden as a repo at rest is, its count going to Show finished, and with Show finished on it draws with its count and chevron. A truly empty heading's press starts a thread in that project (`beginInProject`, features/projects/begin.ts). Tests: Sidebar.projects.dom.test.tsx "hides a live project whose threads are all finished…" and "draws a live project with no threads at all…".
- Docs: one-docket.md says once that Show finished threads and the "N finished" line are two gates.
- Rebased onto r7-projects-host e651ab020, which carries origin/master's status line: the footer's New thread in menu is gone there (one-docket.md "What the old bar did and where it went"). So the footer work of rounds one and two is dropped: no project choices, no busy button, no separator before Chats (there is no menu to separate), no menu picture. The footer is the base's, unchanged. The project start lives in projects/begin.ts and is reached from an empty project's heading; New thread at the head of the column starts in the tab as the base has it. Nothing here edits the composer.
- The CLAUDE.md line moved to docs/agents/index-names.md (the index sat at 17,950 of 18,000 bytes on the base).
- Every commit of this branch is re-authored to the repo's usual identity, set by environment; no git config changed.
- Guards: typeScaleGuard fails on the base's own features/footer/footer.css (lines 13, 14, 42, the status line's), identical on origin/r7-projects-host; this branch does not touch that file.
