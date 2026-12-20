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
job's settings on …"). Setting it back undoes it for new threads.

**Purdue is withheld** (`ONE_KIND_WITHHELD`, src/shared/work/scope.ts): there only his own press makes a project
thread (the `fromJob` start), and the kind would let a thread start one. The home refuses the flip on for it, the sheet
does not offer the switch, and a flip stored there before is never read (`oneKindAt`, `oneKindJob`).

## The kind is stamped at birth

`session_one_kind (session_id, workspace_id, created_at)` (db.ts), written once by the registry at create
(sessions.ts `oneKindJob`), read by the host alone. It is not on `SessionMeta` or the wire: Classic and the phone read
a thread of the kind as the Work thread or project thread it is. A thread is born the kind when:

- it is a Work thread of a job, or a project thread whose job is on this host, and his flip for that job is on now
  (`registry.oneKindAt`, wired in work/ctx.ts: read here, or at the job's home through `withJobSettings` for a
  stand-in; a home that cannot answer, or answers after `ONE_KIND_ASK_MS` (3 s), reads as off, and the start goes on);
- a subagent takes its parent's kind exactly, whatever the flip says now.

Never a reviewer, a Work Chat, a free code thread or his own thread from a job (`by: 'owner'`, which loads his
servers). A thread keeps its kind until it is archived; a move to another host does not carry the row, so the moved
thread is the older walled kind there (it keeps its fence and loses only what the kind adds).

## What the kind adds

1. **A start into a repo is a project thread.** A Work thread of the kind that starts a thread in a code workspace
   its job is linked to (`app_start_thread {workspaceId}`) gets a project thread of its job (scope.ts
   `scopeAtBirth`: `linkFrom` with `projectSector`), so the child has the job's Work tools and the code tools, its
   sends held for his press (`projectPressRequired`). An older Work thread still starts a marked thread (code tools
   alone). Only on the job's live link with its sector (`linkedJob`); an unlinked repo is refused as before. A start
   on another host is stamped there by its own rule (`startLinkedCode`) and stays the marked kind.
2. **A master holds any mix of its own job.** `batchMayHold` (scope.ts): a master born the kind holds every fenced
   thread of its own job (`fencedJobOf`: a Work thread's home, a marked thread's link) — Work threads, project and
   marked threads in any repo on the job's shelf, sub-masters. Never a free thread, his own thread from a job, a Work
   Chat or another job's thread. Masters of the older kind are unchanged. Its steps stay `jobBatchProblem`'s (the
   land step alone for a Work master) until A6 puts ship steps on the project.
3. **The repo's instruction files.** A Claude project thread of the kind reads its checkout's `CLAUDE.md` and
   `.claude/CLAUDE.md` (drivers/claude.ts `withRepoInstructions`, work/oneKind.ts `repoInstructions`), on its
   system prompt before the standing rule. The host reads them once, at the thread's birth, from its freshly cut
   worktree, and keeps them with the stamp (`session_one_kind.instructions`), once per root; a subagent reads its
   root's through the chain of threads of the kind. So
   nothing the thread writes into its checkout later reaches its own prompt, after a restart or a compaction. The read
   takes a regular file with one link, no link at any part of the path, the very file checked (device and inode),
   opened without following a link or blocking, 40 KB each at most. What a landed `CLAUDE.md` says is what a code
   thread in that repo reads too; review before merge is its control, as for any landing. The fence's setting tier stays user-only, so the repo's
   `.claude/settings.json`, hooks, `.mcp.json` and plugins never load. Codex already reads the checkout's
   `AGENTS.md` for a fenced thread, as for a code thread.

## What it does not change

- `codeToolsHidden` (src/shared/work/ids.ts). The app's code tools a Work thread lacks all need a checkout
  (`merge_branch`, the gate); A4's `repo_open` brings `merge_branch` with one. Unhiding them would list dead tools and
  change the bridge's Work list.
- Warm start. Every fenced thread spawns cold (claude.ts `warmable`): a warm `claude` reads the shared Work root at
  its spawn, which a running thread's shell can write before the next start puts it back.
- The fence on every provider, the Outbox hold, sector keys, add-on scope, Purdue's withholds (keyed on its sector)
  and A4's refusal of instruction files in a landing where Purdue's shelf holds the repo.

## First request

No new standing text: the kind adds only the repo's own files under one short heading each
(`oneKind.standing`, src/shared/promptBudget.ts, measured in promptBudget.test.ts). The job's Work tools reach a
Claude thread deferred, as for any project thread.

## Tests

work/oneKind.test.ts (the press, the stamp rules, the master's mix, the instruction files and the fence),
work/oneKindBirth.test.ts (a real registry and the Work mount), OneKindSwitch.dom.test.tsx, promptBudget.test.ts.
