# Ship steps on the project

Slice A6 of the model plan. A workspace project (docs/agents/work-projects.md, "Workspace projects on the job home")
holds the steps that run when a batch lands in it: the kinds a batch has (`land`, `gate`, `release`, `publish`,
`deploy`) and shell steps of his own, each a command line and a folder. He writes them once. Every master that lands
there runs them. A project with no steps is as before: the batch runs its own rules.

## Who writes them

`work.projects.setSteps {workspaceId, revision, projectId, steps}` on the job's home (`WorkspaceProjects.setSteps`,
src/main/server/work/projects/service.ts). It saves the whole list, in order, against the list revision he read. A
stale sheet writes nothing. It is his press alone:

- `OWNER_PRESSES` (localCaller.ts): a bare local socket (`tc-local`, a thread's shell), a socket that named a thread and
  a key without approve are refused at the door; an MCP key whatever it holds.
- `PROJECTS_CAPS` and ownCaps.ts: admin, so only his desktop's own key.
- host.ts `workspaceProjectRequest`: `mustBePerson(by, 'admin')`, and no thread (`fromThread`, `kind: 'model'`), no
  peer, no phone, no relayed call (`via`).
- `shipListProblem` (src/shared/work/workspaceProjects.ts): the batch's own `stepsProblem`. A shell step's folder is
  empty (the project's checkout), his path from the root, or a path inside the checkout with no `..`. Not from `~`.
  A built-in step takes no folder.

No model tool writes, changes or reorders a step. A master reads them by name: `batch_rules` with no field says whose
the steps are and names every other landed project's, each by its name and kind (`shipWords`, batch.ts). A command
he wrote may hold a token, so no thread is shown its words or its folder, and a project's step logs its name, not its
command line, since the log's tail reaches the master.

## How the engine reads them

`deps.ship(projectId)` (batch.ts) asks `registry.workspaceShip`, which A5's part sets on the job's home:
`shipOf` (work/projects/filing.ts). It finds the one workspace project a `projects` row files under through a live
link, the same match `filing` uses, and gives its steps when it is active and has some. The thread's session goes
with each read (the master's for its own project, the landing thread's for another), so a thread born from one job
(`linkFrom.projectSector`) is never given another job's steps, as for its rules. A revoked link, two matches,
a list that does not parse: no steps, never a guess. On a computer that is not the job's home there is no
`workspaceShip`, and every batch there runs its own rules, as before.

## The master's own project

`bindShip` puts his project's steps in the batch row when the batch is set or its end starts (`setRules`, `finish`,
`gate`). A read (`get`, `rules`) writes nothing: it shows his steps over the row (`shipView`). An end in flight (the
guard held, or one of its steps running) keeps the list it began with; its shell steps still read his at the spawn.
The first time his steps take a row, the list it held is kept as `priorSteps`, never run. `shipStepsProblem` (src/shared/contract-batch.ts) refuses any list that
is not his, step by step with `sameStep`: a thread's `batch_rules` and his own `batch.setRules` on the board alike (he
changes them on the project). A master still sets how the batch lands, what follows, the summary and a step's display
name. This holds for every master whose project has steps, Classic or marked. A Work master has no checkout of its
own, so its own list stays the land step alone.

## Every other project the batch landed in

`otherShips` runs in `thenPhase`, after the master's own steps and before the last word, so a restart's resume path
runs it too. `otherProjects` groups the landed threads here by their own project row's workspace project, skips the
master's own, takes each project once (the project row each thread landed in is kept at its landing, `landedIn`, so
a thread moved after it landed does not move its landing), and sorts by his project order (the catalog row's order). Each project's steps
run in that row's checkout, in order:

- `land` and each-landing steps are skipped: their threads landed themselves through `merge_branch`.
- `gate` and `release` run through `runStep` in that checkout on its branch (refused when it stands elsewhere). The
  release takes the app's own notes and never changes the version the master's own publish reads.
- `shell` runs through `runShell` with that project's steps.
- `publish` and `deploy` belong to the master's own project (one Mac publish, one box deploy). In another project they
  are red, with the reason.

A red step stops that project's later steps. The others go on. The master is told each red one and the end stops, as
for a red step of its own. All green, the report names them. The board's rows are `ship:<project>:<step>`, named
"<project> · <step>" (`row.shipSteps`), so the wire shape, Classic and the phone are unchanged. A project whose steps
all passed in this end is not run again after a restart.

## The wall on a shell step

`runShell` takes, for a master's own project with steps and for another project's step, the command and the folder
from the project's steps by the step's id, twice: before the step waits its turn in the host's queue, and again in
the queue's callback just before the spawn. Only the second answer starts anything, so a link a thread swaps in
while the step waits is refused, and a command he changed meanwhile runs as he now has it. It never takes them from the row, a thread's call, a
branch name, a title or a file. A step id that is not his is refused. `shipFolder` (src/main/server/shipFolder.ts)
resolves the folder: a path inside the checkout that climbs out, or that a link inside the checkout leads out of, is
refused, and so is a folder that is not there. The command starts in the folder's real path. Nothing is put into the
command line: no template, no variable of the thread's.

## What a step says to the master

A step's output reaches the master's `<batch-report>` through `stepOutput`: its last 4,000 bytes (`STEP_OUTPUT_MAX`),
with every tag broken (`sealed`, then any `<tag` as `&lt;tag`, in any case). No line a command prints can close the
report or open a `<user-steer>` or `<master-message>`. This covers a shell step's failure, another project's red step,
and `batch_gate`'s gate and release failures.

## batch_gate {project}

`batch_gate {project: "<name>"}` runs another landed project's gate, then its release, from its own steps, in its
own checkout, now (`projectGate`). The thread's `notes` are dropped: the release's notes are the app's. Naming the
master's own project, or a master whose project has steps, runs the batch's own gate and release with the app's
notes. A master whose batch came from a job (a Work master, a marked code master) is refused twice: the bridge
(`workBridgeRefusal`) and the engine (`gate`, `fencedSession`), whatever it names.

## Open

- **A project with no steps is no wall.** A master whose project has no steps (every project, until a steps screen
  exists), or a master on a computer that is not the job's home, keeps today's behaviour: its `batch_rules` may name
  a shell command, as before. The plan's line "run a command at a batch's end: wall after A1 and A6" is not true yet.
  It becomes true when a project with no steps runs land alone and the board says "no ship steps", which ships with
  the steps screen or the Review sheet's proposal (the master's ruling, 2026-12-19).
- **Shell steps run in the live checkout**, not a clean checkout of the commit the end judged (`gateTree`). An
  uncommitted file there (a `package.json` script, a Makefile, a thread's edit in progress) decides what his command
  does. This was already so for a master's own shell steps; it now reaches every landed project too.
- **A thread that landed on another computer** is not grouped under its project: its checkout is not here.
- **`batch.get` over a bare socket** still carries the bound rules, command words included, to any local reader
  (A1's read surface). The app's thread tools show names only; a thread's shell on the home can read the same words
  from the database, so taking them off the socket would be no wall until A3.

## Tests

`batchShip.test.ts` (the engine, on scratch git repos), `workspaceProjects.test.ts` "ship steps" (the store and the
callers), `localCaller.test.ts` (the door).
