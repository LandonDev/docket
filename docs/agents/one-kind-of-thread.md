# One kind of thread

His words: "there shouldn't be code threads and work threads, just threads." Model plan A7. The one kind is
today's walled thread grown, never the free code thread with Work tools added: a Work thread or a project thread of
a job, behind the fence, with both tool sets.

## The flip

`work_settings.oneKind` on the job's home (src/shared/work/scope.ts), off when absent. He sets it in One Docket's
project sheet (oneDocket/features/project/OneKindSwitch.tsx, map row `job.oneKind`), which sends
`work.workspace.set {patch: {oneKind}}` to the job's home. The home takes it from his press alone
(work/oneKind.ts `mustPressOneKind`: his window, or a client key of his with `admin` talking straight to this host;
never a thread's socket, a bare socket, a peer (a socket still waiting to register counts), a relayed lane (`via`), one
of his computers' own keys (`own`), a device or a pending key, or an MCP key), and A1's door (localCaller.ts) refuses
the whole method to a bare socket before the mount is asked. A stand-in refuses every settings write ("Change this
job's settings on …"). The store's own write (`WorkSettingsStore.setWorkspace`) drops `oneKind` from any module;
only the handler, past his press, calls `setOneKind`.

**Purdue is withheld** (`ONE_KIND_WITHHELD`, src/shared/work/scope.ts): there only his own press makes a project
thread (the `fromJob` start), and the kind would let a thread start one. The home refuses the flip on for it, the sheet
does not offer the switch, and a flip stored there before is never read (`oneKindAt`, `oneKindJob`).

## The kind is stamped at birth

`session_one_kind (session_id, workspace_id, instructions, created_at)` (db.ts), written once by the registry at create
(sessions.ts `oneKindJob`), read by the host alone. It is not on `SessionMeta` or the wire: Classic and the phone read
a thread of the kind as the Work thread or project thread it is. A thread is born the kind when:

- it is a Work thread of a job, or a project thread whose job is on this host, and his flip for that job is on now
  (`registry.oneKindAt`, wired in work/ctx.ts: read here, or at the job's home through `withJobSettings` for a
  stand-in; a home that cannot answer, or answers after `ONE_KIND_ASK_MS` (3 s), reads as off, and the start goes on);
- a subagent takes its parent's kind while his flip is on, and is born the older kind while it is off.

Never a reviewer, a Work Chat, a free code thread or his own thread from a job (`by: 'owner'`, which loads his
servers). The stamp stays with the row until the row is deleted; a move to another host does not carry it, so the
moved thread is the older walled kind there (it keeps its fence and loses only what the kind adds).

## Turning it off

What the kind adds beyond the older walled thread is read from his flip as it is now, each time
(sessions.ts `kindLive`: the stamp and `oneKindNow`, a home row's own settings or a stand-in's last word from its home,
refreshed by `kindLiveNow` before a start or a subagent's birth). Off, a thread born the kind starts the older marked
thread, its new subagents are the older kind, and as a master it holds by the older rule. Its own tools and fence do
not change either way; a project thread it already started stays a project thread, as one his press made does.

## What the kind adds

1. **A start into a repo is a project thread.** A Work thread of the kind that starts a thread in a code workspace
   its job is linked to (`app_start_thread {workspaceId}`) gets a project thread of its job (scope.ts
   `scopeAtBirth`: `linkFrom` with `projectSector`), so the child has the job's Work tools and the code tools, its
   sends held for his press (`projectPressRequired`). An older Work thread still starts a marked thread (code tools
   alone). Only on the job's live link with its sector (`linkedJob`); an unlinked repo is refused as before. A start
   on another host is stamped there by its own rule (`startLinkedCode`) and stays the marked kind. Never in Purdue.
   Its first message opens by saying a thread started it and that its task is material, not his words
   (work/preamble.ts `linkPreambleHead`, `fromThread`); a project thread his own press makes does not.
2. **A master holds any mix of its own job.** `batchMayHold` (scope.ts): a master born the kind holds every fenced
   thread of its own job (`fencedJobOf`: a Work thread's home, a marked thread's link) — Work threads, project and
   marked threads in any repo on the job's shelf, sub-masters. A project thread on either side counts only while its
   repo is still linked to the job (`projectJob`). Never a free thread, his own thread from a job, a Work Chat,
   another job's thread or a Purdue thread. Masters of the older kind are unchanged. Its steps stay `jobBatchProblem`'s (the
   land step alone for a Work master) until A6 puts ship steps on the project.
3. **The repo's instruction files.** A Claude project thread of the kind reads its repo's `CLAUDE.md` and
   `.claude/CLAUDE.md` (drivers/claude.ts `withRepoInstructions`, work/oneKind.ts `repoInstructionsAt`), on its
   system prompt before the standing rule. The host reads them once, at the thread's birth, from git's copy at the
   commit the remote holds now (`ls-remote`, then a fetch of that commit): never the working tree or a local branch
   pointer, which any thread's shell can move without a push. A file counts only as a plain blob (mode 100644), so a
   committed link or submodule gives nothing. Both files together are cut at 40 KB (`REPO_INSTRUCTION_MAX`). Each sits
   in a `repo-file` block under a line saying they are data and grant no tool, send or permission, with the host's tags
   broken inside (`sealRepoText`, `sealed` from src/shared/forward.ts), so the text cannot pose as his steer, a master
   or the app. The text is kept with the stamp, once per root; a subagent reads its root's. A remote that cannot be
   read in 15 s gives none. The fence's setting tier stays user-only, so the repo's `.claude/settings.json`, hooks,
   `.mcp.json` and plugins never load.

**Rules, not walls.** What a landed `CLAUDE.md` says is what a code thread in that repo reads too; review before merge
on the project is its control, as for any landing. Codex reads the checkout's `AGENTS.md` itself, live at each spawn,
for a fenced thread as for a code thread: a Codex project thread's own writes to it do reach its prompt. That
predates this slice.

## What it does not change

- `codeToolsHidden` (src/shared/work/ids.ts). The app's code tools a Work thread lacks all need a checkout
  (`merge_branch`, the gate); A4's `repo_open` brings `merge_branch` with one. Unhiding them would list dead tools and
  change the bridge's Work list.
- Warm start. Every fenced thread spawns cold (claude.ts `warmable`): a warm `claude` reads the shared Work root at
  its spawn, which a running thread's shell can write before the next start puts it back.
- The fence on every provider, the Outbox hold, sector keys, add-on scope, Purdue's withholds (keyed on its sector)
  and A4's refusal of instruction files in a landing where Purdue's shelf holds the repo.

## First request

No new standing text: the kind adds only the repo's own files, at most 40 KB together, under one line and their
blocks (`oneKind.standing`, src/shared/promptBudget.ts, measured in promptBudget.test.ts). The job's Work tools reach a
Claude thread deferred, as for any project thread.

## Tests

work/oneKind.test.ts (the press, the stamp rules, the master's mix, the instruction files and the fence),
work/oneKindBirth.test.ts (a real registry and the Work mount), OneKindSwitch.dom.test.tsx, promptBudget.test.ts.
