# Project preambles: the house rules once per project

- Every brief for a project used to open with the same rules (worktree,
  gate, merge rule, what never to touch, which skills to use for UI). They
  are a **preamble** now: markdown on the project row (`projects.preamble`,
  `preamble_enabled`) edited from the project header menu → "Preamble…"
  (src/renderer/src/chrome/PreambleDialog.tsx, a large dialog: the editor
  and its word count beside a live preview, the switch under both, the
  variables in one mono line with their meanings on tooltips), and a
  workspace default (`workspaces.preamble`, the workspace menu → "Preamble…")
  for projects without their own. A project switched off carries nothing,
  whatever the workspace says. RPCs `project.setPreamble` and
  `workspace.setPreamble` (admin). A linked code workspace's default lives
  on the box and follows it on every computer but a managed one (docs/box.md
  "One project across hosts: settings live on the box"). The temp-code workspace's default is
  seeded once from the old house-rules block (`HOUSE_PREAMBLE`,
  `seedHousePreamble` at boot; marker setting `preamble-seeded:house`), so
  a cleared default stays cleared. Its keep-off line names the installed app
  by both names, `/Applications/Docket.app` and `/Applications/TempCode.app`
  for an old install. A default saved before that change keeps the old line
  (TempCode.app alone) until someone edits it in "Preamble…"; nothing
  rewrites a saved default but the one migration from `HOUSE_PREAMBLE_V1`.
- Application: `decidePreamble` (src/main/server/projectPreamble.ts) runs
  in `SessionRegistry.send` on the FIRST message of a thread in a project,
  which every start path ends in: the composer, plan → build,
  app_start_thread (including on another host), spawn_agent children
  (`preamble: false` on the spec opts a child out; a child of a parent that
  opened without one opens without one; a parent on another host is
  unknown, so its child follows the project), a thread started over the
  cross-host `thread.start`, and the phone's New thread. The harness reads
  `## Project rules` + the text + `## The task` + what the person wrote,
  after the thread instructions and the project context. `{{worktree}}` (a
  slug from the thread title, or the first line of an untitled thread's
  message), `{{project}}` and `{{host}}` (the machine name) are substituted
  then; an unknown `{{name}}` stays as written. A Work thread opens with
  the Work preamble first (`decidePreamble`'s `work`, under `## Work
  rules`), which no opt-out, parent or switched-off project drops, and
  which a thread with no project carries too; the project's own text
  follows it ([work-scope.md](work-scope.md) "The preamble"). A thread of
  a master's batch reads the master's standing rules last
  (`decidePreamble`'s `master`, the block `MasterRules.blockFor` makes under
  `## The master's rules`: [master-threads.md](master-threads.md) "The
  master's standing rules"), after the project's text and without it too:
  with no project rules the block opens the message under its own heading
  (`composePreambled`). The spawner's `preamble: false` is of the project's
  rules alone: the master's still ride, and a child of a parent whose stamp
  is the master's rules alone opens without the project's, as its parent
  did. They are part of the same stamp, so the transcript folds them
  with the project rules, and the thread keeps the text it started with: a
  later edit reaches it as a line, never by rewriting the stamp.
- Display: the user-text row keeps the person's text as `text` and the
  rules as `preamble: { text, words }` (the stamp), so the transcript shows
  the brief with "Project rules 212 words" (the lead medium) folded above it
  (src/renderer/src/surfaces/PreambleRow.tsx; click opens the text). The
  thread keeps the text it started with: edits reach new threads only, and
  a first message held back by a failed boot reaches the harness with the
  block its row carries (`store.firstUserPreamble`). The pure parts live in
  src/shared/preamble.ts; proof is src/main/server/projectPreamble.test.ts
  (one test per start path).
- A thread that opens a repo with `repo_open` reads that project's text in the
  answer ([workspace-links.md](workspace-links.md) "An opened repo is the
  thread’s checkout"), once at the open and again when it asks again.
