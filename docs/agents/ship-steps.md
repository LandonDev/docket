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

No model tool writes, changes or reorders a step. A master reads them: `batch_rules` with no field says whose the
steps are and lists every other landed project's (`shipWords`, batch.ts).

## How the engine reads them

`deps.ship(projectId)` (batch.ts) asks `registry.workspaceShip`, which A5's part sets on the job's home:
`shipOf` (work/projects/filing.ts). It finds the one workspace project a `projects` row files under through a live
link, the same match `filing` uses, and gives its steps when it is active and has some. A revoked link, two matches,
a list that does not parse: no steps, never a guess. On a computer that is not the job's home there is no
`workspaceShip`, and every batch there runs its own rules, as before.

## The master's own project

`bindShip` puts his project's steps in the batch row each time the batch is read, set or run (`get`, `rules`,
`setRules`, `finish`, `continueEnd`, `gate`). `shipStepsProblem` (src/shared/contract-batch.ts) refuses any list that
is not his, step by step with `sameStep`: a thread's `batch_rules` and his own `batch.setRules` on the board alike (he
changes them on the project). A master still sets how the batch lands, what follows, the summary and a step's display
name. This holds for every master whose project has steps, Classic or marked. A Work master has no checkout of its
own, so its own list stays the land step alone.

## Every other project the batch landed in

`otherShips` runs in `thenPhase`, after the master's own steps and before the last word, so a restart's resume path
runs it too. `otherProjects` groups the landed threads here by their own project row's workspace project, skips the
master's own, takes each project once, and sorts by his project order (the catalog row's order). Each project's steps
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
from the project's steps read at that moment, by the step's id. It never takes them from the row, a thread's call, a
branch name, a title or a file. A step id that is not his is refused. `shipFolder` (src/main/server/shipFolder.ts)
resolves the folder: a path inside the checkout that climbs out, or that a link inside the checkout leads out of, is
refused, and so is a folder that is not there. The command starts in the folder's real path. Nothing is put into the
command line: no template, no variable of the thread's.

## batch_gate {project}

`batch_gate {project: "<name>"}` runs another landed project's gate, then its release, from its own steps, in its
own checkout, now (`projectGate`). The thread's `notes` are dropped: the release's notes are the app's. Naming the
master's own project, or a master whose project has steps, runs the batch's own gate and release with the app's
notes. The tool is still not offered to a master whose batch came from a job (apptools.ts): the engine's
refusal no longer stands in the way of a project's steps, so offering it is one line once its prompt cost is measured.

## Tests

`batchShip.test.ts` (the engine, on scratch git repos), `workspaceProjects.test.ts` "ship steps" (the store and the
callers), `localCaller.test.ts` (the door).
