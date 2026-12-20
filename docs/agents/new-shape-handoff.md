# A8 hand-off: the new shape in view

Branch `r7-new-shape`, built on the owner's MacBook Pro. A workspace holds optional projects, each with one repo or
none, and every thread is one kind. One Docket draws that shape only for a workspace whose flip is on
(`work_settings.oneKind` on the job's home, [one-kind-of-thread.md](one-kind-of-thread-handoff.md)). With the flip
off, or in Classic, nothing looks or acts differently.

## Base and range

- Cut from origin/master `1b7409c4a`. On top, in order: a merge of `origin/r7-projects-host` (A5), then picks of
  `r7-projects-screens`, `r7-one-kind-of-thread` and `r7-ship-steps` (A6), ending at `77c78575f`. CLAUDE.md is
  master's, whole.
- Then three base fixes, picked from the bases' newer tips so the typecheck is clean: `e651ab020` (projects-host),
  `8d82b9ae2` (one kind), `6b159c9da` (ship steps). They drop out once those tips are under this branch.
- This slice's own commits are the three after those picks, and the pictures commit. The last one only adds
  `.handoff-pictures/`, which the train drops. Rebase only these once the bases are on master.

## What is built

- **The flip in the window.** `oneKind.ts` holds each job's flip as last read from its home (`work.workspace.get`,
  read while a sidebar or settings sheet is mounted) and keeps it across launches, so the first frame matches.
  `OneKindSwitch` puts the answer of its own read and save there too.
- **One door.** In a flipped workspace, the window's New thread (Frame.tsx → `oneDoor`) starts in the project of
  the thread on screen, or at the workspace when it is in none, and never asks code or Work. Its tip and
  accessible name say where (`useDoorLabel`): "New thread in Launch", or plain "New thread" at the workspace. A project with a repo
  starts in that repo's checkout (its own row, or the repo's home project with this job pinned as origin); a
  LifeOS project with no repo starts in its mirror at the workspace; a thread outside every project starts at the
  workspace. The host stamps the kind at birth (A7). Where the place is out of reach or no start port is set, the
  door returns false and today's New thread runs.
- **A heading's menu.** In a flipped workspace, the column's own section's menu leads with New thread; a project's
  leads with New thread (when it has somewhere to start) and Project settings…. Fold, Move and the repo's rows
  follow, as today.
- **The project's sheet** (`ProjectSheet.tsx`, a small modal named after the project): Repo, or None; Ship steps as
  a numbered list, a shell step showing its command. Edit opens the step editor (`StepList`, the master's rules
  editor pulled out and shared) in its own dialog; Save sends `work.projects.setSteps` against the list revision
  read. Edit shows only where the link may call it; the host takes only his press (A6). A refusal stays in the
  editor, worded. Bones while the list is read; a failed read says so with Retry; the sheet closes if a later read
  drops the project. Save is held while a shell step's draft is open, and Enter in the draft adds the step (here and
  in the master's rules dialog).
- **Where a thread lives.** Its head names its project in place of the job (WorkCrumb `project`), once, with no
  chip and no link. A thread in no project keeps the job's name. Lists already file rows under project headings
  and name the project on a Needs you row (A5 screens).
- **Servers and tool rules** keep their one home: the workspace's settings sheet (workspace grants are per job).
  The project sheet links nowhere else and repeats nothing.

## Words

The sweep of One Docket for two kinds of thread found none left after A7: "Chats" and "Work chats" name places
outside workspaces (now spelled "Work Chats" everywhere), "New code folder…" adds a repo, and the switch's own line describes the flip. They stay.
New words: New thread and Project settings… in a heading's menu; Repo, None, Ship steps, Edit in the sheet; Ship
steps as the editor's title.

## Decisions

1. Built on cherry-picked bases; master's CLAUDE.md taken whole.
2. Everything is gated on the flip; flip off is today's app, proven by the unchanged menu test.
3. New thread uses the shown thread's project, and falls back to today's door where it cannot start.
4. No project page: threads stay in the column under the heading, the sheet holds repo and steps.
5. Servers and tool rules stay in the workspace's settings (one home per setting).
6. StepList is shared with the master's rules dialog, whose behaviour and tests are unchanged.
7. Save is held while a shell step's draft is open, in the sheet's editor and the rules dialog alike; Enter in the
   draft adds the step rather than submitting.
8. The head names the project through two optional policy methods; Classic registers no policy.
9. The sheet's two facts, Repo and Ship steps, share one label voice: small muted headings.
10. "Work chats" became "Work Chats" wherever it was a label, the Away list included.
11. settings.md names a project's homes: steps in its sheet, servers, tool rules and the flip on the workspace.

## Contract changes

- No host method, table or column. The sheet calls A6's `work.projects.setSteps`; the flip is A7's.
- Renderer only: `WorkspacePolicy` gains optional `projectName(id)` and `subscribePlace(listener)`; `WorkCrumb`
  takes an optional `project`; `features/projects/store.ts` exports `setSteps`; `filing.ts` exports `Groups`.

## Tests

`Sidebar.projects.dom.test.tsx` (flipped menu, sheet from the menu, fallback door; the flip-off menu test
unchanged; New thread's name in and out of a project, flip on and off), `ProjectSheet.dom.test.tsx` (bones,
failed with Retry, repo, none, steps, may not, dropped, save refused then saved, Save held over a shell draft and
Enter adding it), `RulesDialog.dom.test.tsx` (the same draft rule),
`door.dom.test.ts`, `start.dom.test.ts` (head names no project until flipped), `WorkCrumb.dom.test.tsx`;
RulesDialog and MasterRulesDialog tests rerun.

## Not proven

- No window proof: pictures are `ui:preview` fixtures with made-up names, of the project sheet (ProjectSheet.preview)
  and a thread's head naming its project (WorkCrumb.preview's last row, cropped). The New thread door has tests, no picture. A live start through each door (row,
  repo, mirror) and the head's project name on a running thread want a pass on the mini.
- The flip is read when a sidebar or the settings sheet mounts; a flip changed on another computer shows on the
  next read (the column mounting again, or the link reopening), not at once.
- `scripts/claudeMdBudget.test.ts` "links every file in docs/agents exactly once" fails on this file, as it already
  does on the bases' hand-offs: the brief adds no CLAUDE.md line. The train takes or drops hand-offs as it does theirs.

## Left for the next release

The door, the words, the project in the head and the project sheet are whole. From the review, left as they are:

- New workspace's kind choice still says "Project | Code folder" (`NewWorkspace.tsx:68`), where "project" now means
  the thing inside a workspace.
- "Project settings…" opens a sheet whose only setting is its steps; "Project…" may read truer.
- The job's coloured dot sits before a project's name in the head; check on real data that it does not read as the
  project's own colour.
- The flip held in localStorage can lag on another computer until the column mounts again; a push of
  `work.workspace` changes would close it.

typecheck: clean at the hand-off's head (`~/r7-ship/tc.sh`); guards: left to landing
