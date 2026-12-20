# A6 hand-off: ship steps on the project

Branch `r7-ship-steps`, built on the owner's MacBook Pro. The account is [ship-steps.md](ship-steps.md).

## Base and range

- Cut from origin/master `c1143719c`. `origin/r7-only-your-window` (A1) and `origin/r7-projects-host` (A5) were picked
  on top, in that order, ending at `e8ed6bb5a`. Three conflicts were resolved by hand: CLAUDE.md (master's file kept
  whole, A1's one line folded in), `server/index.ts` (the sister block kept and A1's `batch.setRules` lines taken
  as A1's later commit leaves them), and `sessions.ts` (the sister's no-preamble turn plus A5's `remoteRules`).
- This slice's own commits are `e8ed6bb5a..r7-ship-steps`: four commits, the last of them this file. A train can
  take only those once A1 and A5 land. When either moves, rebase on it.

## What changed

- **`work.projects.setSteps`** (contract-work-projects.ts, workspaceProjects.ts `projectSetSteps`,
  service.ts `setSteps`, host.ts). Saves a project's whole list on the job's home against the list revision he
  read. `shipListProblem` applies the batch's `stepsProblem` plus the folder rule: a shell step's folder is empty
  (the checkout), his path from the root, or a path inside the checkout with no `..` and not from `~`.
- **His press only.** It is in `OWNER_PRESSES` (localCaller.ts) and ownCaps' admin list, has cap admin in
  `PROJECTS_CAPS`, and must pass `mustBePerson(admin)` with no thread, peer, phone or relayed caller.
- **The engine's read.** `shipOf` (filing.ts, sharing `filing`'s match through a live link) is set as
  `registry.workspaceShip` on the job's home and reaches `Batches` as `deps.ship` (index.ts).
- **The master's own project.** `bindShip` puts the project's steps in the batch row at every read, set and run.
  `shipStepsProblem` refuses any other list from a thread's `batch_rules` and from his `batch.setRules`. Land
  mode, then, summary and a step's display name stay the master's.
- **Other landed projects.** `otherShips` runs in `thenPhase`: each project once, in his order, in its own row's
  checkout. A red step stops that project's rest, and the master is told each. Publish and deploy outside the
  master's own project are red, with the reason. Board rows are `ship:<project>:<step>`, named "<project> · <step>".
- **The shell wall.** `runShell` takes the command and folder from the project's steps by step id at the run, for
  the own project (each-landing too) and for other projects. `shipFolder.ts` refuses a folder that climbs out of
  the checkout, that a link leads out of, or that is not there. The command starts in the folder's real path.
- **`batch_gate {project}`** (apptools.ts shape, gate.ts words, app-mcp-bridge.mjs copy). It runs another landed
  project's gate and release in its checkout (`projectGate`). The thread's `notes` are dropped, and another
  project's release never changes `row.version`.
- **Read by a master.** `batch_rules` with no field says whose the steps are and lists each other landed project's
  steps (`shipWords`).
- **Docs.** ship-steps.md (new), work-projects.md, master-threads.md, index-names.md, one CLAUDE.md entry.

## Who may call each method

| Method or tool | Who | Refused |
|---|---|---|
| `work.projects.setSteps` | His window on the job's home, or a client key of his with approve and admin | tc-local and any bare socket, a socket that named a thread, a thread's token or Work tool (`kind: model`, `fromThread`), a peer, an MCP key, the phone, a relayed call, a read key a bare socket made |
| `work.projects.list` (where he reads the steps) | As A5: his window | As A5 |
| `batch_rules` (thread) | A master: land mode, then, summary, a step's name | Any change to a project's steps, adding, dropping, reordering or naming a command |
| `batch.setRules` (his press, A1) | Him: the same fields | A steps list that is not the project's (he changes it on the project) |
| `batch_gate {project}` | A master not from a job (the tool list is unchanged) | A project the batch did not land in, one with no gate, a checkout off its branch |

## What can now run a command at a batch's end, and who may make it do so

- **What runs.** Shell steps on a project, and its gate and release (the repo's own `scripts/gate.ts` and
  `scripts/release.ts`), in that project's checkout on the job's home. They run when a batch lands in the project,
  or early through `batch_gate {project}`.
- **Who may make it.** Only he chooses which command and which folder (setSteps). A master only decides when: its
  batch lands, and it calls `batch_gate`. Nothing a thread wrote is put into the command line or the folder.
- **What stays as today.** The scripts a step runs are the repo's own files, so a thread that lands a change to
  `scripts/gate.ts` changes what the gate does. This is no different from every batch today, and review before
  merge is what guards it. A thread's shell can still write the database on its computer, as the plan's security
  section says. A3 is the wall for that.

## Walls and rules

Each wall is a refusal in code, with its test:

1. A step write from any caller but his window or his approving client key: `OWNER_PRESSES` plus host.ts
   (localCaller.test.ts "a project's ship steps"; workspaceProjects.test.ts "keeps setSteps out of thread, peer and MCP
   calls", now with the phone and `via` too).
2. A stale sheet: refused against the revision (workspaceProjects.test.ts "saves his whole list").
3. A folder that climbs out of the checkout or starts at `~`, or a folder on a built-in step: refused at the save
   (`shipListProblem`, it.each).
4. A master swapping, adding, dropping or reordering a step, or naming a command: `shipStepsProblem`, for every
   master whose project has steps (batchShip.test.ts "are the batch's steps").
5. His board's `batch.setRules` with other steps: refused with words to change them on the project (same test).
6. A list written into the batch row behind every check: never runs. His command and folder are read from the
   project at the run (batchShip.test.ts "runs his command in his folder"; "each landing").
7. A branch name or title of the thread's: never in the command (the same test lands `x;touch BRANCH-RAN` with title
   `$(touch TITLE-RAN)` and checks no file appears).
8. A link a thread landed in place of his folder: refused, and nothing starts (batchShip.test.ts "refuses a folder a link").
9. A shell step id that is not his: refused (`runShell`, "it is not one of <project>'s ship steps").
10. `batch_gate`'s `notes` from a thread: dropped when a project's steps drive (batchShip.test.ts "batch_gate {project}").
11. A row whose steps do not parse, a revoked link, or two matching projects: no steps, never a guess
    (workspaceProjects.test.ts "the engine reads").

Rules, not walls: a thread's shell on the job's home can still edit the database or the checkout's scripts (A3).

## What I proved

- Tests only, on scratch git repos and made-up projects. No real release, publish or deploy ran.
- `batchShip.test.ts`: 10 new, all pass.
- `workspaceProjects.test.ts`: 37 pass, ship steps among them.
- `localCaller.test.ts`: 401 pass.
- `batch.test.ts`: 588 pass, 1 skipped.
- Also pass: `app-bridge.test.ts` (the bridge copy of `batch_gate`), `work/projects/*`, `batchNeeds.test.ts`.

## What I did not prove

- No screen. There is no steps editor in a project's settings, and A5's Review sheet does not propose steps from
  past masters. Until a One Docket build adds them, setSteps is reached only by a call from his window.
- No run on a copy of his real data.
- No restart during another project's steps, beyond the code path: passed projects are skipped on resume, and
  lost ones run again.
- A thread that landed on another computer is not grouped by its project, because its checkout is not on this host.
  A master on a computer that is not the job's home reads no steps and runs its own rules, as before.
- `batch_gate` is still not offered to a master whose batch came from a job. Offering it changes the master's
  bridge list, so its budget would need measuring first.
- `scripts/claudeMdBudget.test.ts` fails on `docs/agents/only-your-window-handoff.md` (A1's), which has no index
  entry. That is A1's to link. This slice's two files are linked.

## Proof for the master to run on a copy (another computer)

On the box, on a copy with the proof kit (scripts/one-docket-proof/README.md), with an isolated instance:

1. In a linked workspace with A5 applied, call `work.projects.setSteps` from the copy's owner window for project
   X: `[gate, {id:'smoke', kind:'shell', run:'echo smoke', cwd:''}]`. Then call it again over a bare `tc-local`
   socket. Expect it refused, with `notHisWords`.
2. Start a master in X with two threads: one in X and one in project Y, whose steps are `[shell 'echo y']`. Both
   land through `merge_branch`. Expect board rows land, gate, smoke, then `Y · Shell`. Each command runs in its own
   checkout, which the step log's `$` line and the folder show.
3. Have the master call `batch_rules {steps:[...a shell step]}`. Expect it refused. Press a step change on the board
   (`batch.setRules`). Expect "change them in the project's settings".
4. Make Y's step `exit 3`, land again, and expect Y's later step to stay pending while X's pass. The report names Y.
5. Call `batch_gate {project:'Y'}` with Y holding `[gate, release]`, on a scratch repo with no origin push.
   Expect its gate and release to run in Y's checkout.

Never on his data, and no real publish or deploy.

## Decisions

- Another project's rows go on the board by name and id, with no new wire field, so Classic and the phone stay
  untouched.
- Publish and deploy stay with the master's own project.
- His board cannot change a project's steps. The project is the one place.
- `batch_gate` stays off the job masters' tool list for now.
- Host and engine only: no screen in this slice.
- Steps are read only on the job's home, with no read across computers.

Typecheck and guards: left to landing.
