# Model tests

He writes tasks, runs each by a lineup of models, and judges the results blind. The plan is
.temp-code/plans/r7-model-tests.md. This page covers the host (slices 1 and 2) and the judge's host side.
The Models page and the judging screen are One Docket's (`oneDocket/features/modelTests/`) and are built
against this contract.

## The contract

`src/shared/contract-modelTests.ts`. Reads need `read`. Writes need `admin`, and his press besides:
`testsWriteRefusal` (modelTests/rpc.ts) allows his window, or a client key of his that holds admin. It never
allows a thread's shell (a local socket on a host with no desktop), a computer's link or an MCP key. A task
names commands the host runs, and a run spends his limits.

| Method | What it does |
|---|---|
| `tests.tasks.list` / `.set` / `.remove` | Tasks. `.set` fills what he left out from the kind (`KIND_DEFAULTS`, `taskFrom`). |
| `tests.settings.get` / `.set` | His queue defaults, setting `modelTests.run`: `atOnce` 3, `yields` true, `share` 0.5, `minutes` null. |
| `tests.run.estimate` | What a run would take, before it starts (`estimateRun`). Nothing is made. |
| `tests.run.start` / `.list` / `.get` / `.stop` / `.skip` / `.remove` | Runs. `.get` gives counts by model (`progress.seats`) and counts by task (`tasks`), never both on one row. |
| `tests.attempt.get` | One attempt with its model and its words. Refused until he pressed Reveal on its task. |
| `tests.judge.list` / `.get` | The blind read: letters, results scrubbed of every model's name, his latest judgement. |
| `tests.judge.set` / `.history` | A judgement, part done or whole. Each save is a new revision. |
| `tests.reveal` | Which model each letter was, with time and tokens, for one task or the whole run. |

The push `{ push: 'tests.run', runId }` names no thread. Every method is `'link'` in contract-relay.ts. Tasks,
runs and judgements live in the app database of the host that runs them (`test_tasks`, `test_runs`,
`test_attempts`, `test_judgments`; modelTests/store.ts). Runs start on the box.

## A task

A task has a title, a workspace by its synced key (`code:<linkId>`, `job:<sector>`) or none, a kind in his
words, a thread type (implementation, chat, research or planning), the brief, and a start: nothing, or a repo
on the running host at a commit. It also has what a result is (`reply`, `diff`, a `file` inside the folder, a
`check` command), an optional setup command, the add-ons it may use, house rules on or off, and an optional
lineup of its own. `taskProblem` refuses a diff, check or setup with no repo, and a task with no result.

## The trial mark

An attempt is an ordinary thread made through `SessionRegistry.startWith` with `trial: { attemptId, cwd }`.
That option is the host's word alone: `createSession` never passes it, and a client param named `trial` or
`internal` is dropped. `create` marks the thread in `trial_sessions` before its row exists. A helper made
under a trial thread is marked too. `isTrial` (modelTests/fence.ts) is a lookup in a Set the store loads at
boot, before the registry reads a row.

An attempt has no project and no workspace. It joins no batch, no mirror and no shared `.temp-code`. It runs
at full access in its scratch folder.

## The fence: what an attempt cannot do, and what stops it

| It cannot | Stopped by | Test |
|---|---|---|
| Land | `landsNothing` reads `isTrial`, so `merge_branch` refuses it | fence.registry.test.ts |
| Push or open a PR | The scratch clone has no remote. `trialEnv` takes out every git, GitHub and other token, `SSH_AUTH_SOCK` and git's askpass and ssh commands. It points `GH_CONFIG_DIR` and `GIT_CONFIG_GLOBAL` at empty files and sets `protocol.allow=never` by env, so git reaches no repository by any transport, a local path included | fence.test.ts, scratch.test.ts |
| Start or write to a thread, write a plan, show a page, change an add-on or skill | Claude lists only `TRIAL_APP_TOOLS` (`trialListed` in apptools.ts), and a PreToolUse hook (`fenceTrialOptions`) refuses every other app tool and any MCP server but `app` and `orchestrator`. The bridge lists `TRIAL_TOOLS` (`TEMP_CODE_TRIAL`), and `bridgeCallRefusal` refuses every method outside `TRIAL_BRIDGE_METHODS` | fence.registry.test.ts, fence.test.ts |
| Use Claude's own outward tools | `TRIAL_DENIED_BUILTINS`: AskUserQuestion, Cron*, RemoteTrigger, ScheduleWakeup, SendMessage, ListAgents, Task, Agent, Workflow, PushNotification | fence.test.ts |
| Load his MCP servers, plugins or connectors | Claude: `strictMcpConfig` and `ENABLE_CLAUDEAI_MCP_SERVERS=false`. Codex: every server his config.toml names, any transport, off (`userServerNames`, read from the file), and plugins, apps and hooks off (`codexWorkArgs`, `workFeatures`) | fence.test.ts; the live proof reads every process under an attempt |
| Send through an add-on | Its scope is `~trial:<attempt>` and holds only the add-ons its task names (addons/scope.ts). The gate (work/outbox/catch.ts) runs only a tool its server lists as read-only, on an add-on the task names | fence.test.ts |
| Drive a computer or a Mac | `offersComputerTools` is false, there is no computer token in its bridge, and no Mac tools | fence.registry.test.ts |
| Use another model | `orchSpawnAgent` passes its spawn through `trialSpawn`: the attempt's own seat, no other host, no worktree | fence.registry.test.ts |
| Wait on him | Its question is answered at once with `TRIAL_NO_ANSWER` | fence.registry.test.ts |
| Show in his lists, pushes, search or notices | `listRaw` leaves it out unless the host asks `{ trials: true }`. `onMeta` and `onEvent` give it only to listeners that asked for attempts (the scheduler, the runner, the process guard, ports and resources). `session.search` filters its hits | fence.registry.test.ts |
| Move to another computer | `moveBlocker` | fence.registry.test.ts |
| Run on an unproven harness | `trialProviderRefusal`: Claude Code and Codex only | fence.registry.test.ts |

**What nothing stops.** The fence has no file or network sandbox. An attempt's shell can still read files of
his by path (`~/.config/gh/hosts.yml`, `~/.codex/auth.json`), write outside its folder, reach the network with
curl, and undo the env rules in its own shell (`env -u GIT_CONFIG_COUNT`). Every code thread on the box has
that reach today. A hard wall needs a sandbox per attempt, which is its own plan.

## The scratch copy

modelTests/scratch.ts. `makeScratch` runs `git clone --shared --no-checkout` under
`~/.temp-code/trials/<hash of the data dir>/<attempt>`, checks the commit out detached, and removes every remote
and local branch. Nothing is linked from his checkout. The setup command runs there with the host's
environment, before any model touches the folder. The check command runs model-written code, so it gets
`trialEnv`. `diffOf` reads through a throwaway index, leaves out harness folders (`.claude`, `.codex`, …) and,
when the folder itself is unchanged, takes the largest change on a branch the thread made.

## The run

modelTests/runner.ts holds a run's attempts in `test_attempts`. It makes a thread only when `nextMove`
(shared/modelTests.ts) lets one start. The checks, in order:

1. Fewer live attempts than `atOnce`.
2. Memory is not under the floor (`admission.memoryLow`). His `yields` setting cannot wave this.
3. The host has at least two free slots, so an attempt never takes the last.
4. With `yields`, no real thread is queued (`registry.realQueued`).
5. The next seat round-robin whose model has room now and has not used `share` of the room it had when the run began (`seatRoomOf`).

A limited model waits and the others go on. Skip leaves a seat out. An attempt is captured when its thread
has begun and then rested for 2 s with no helper at work. After a restart the runner reads its table again,
captures what ended meanwhile and sets an attempt cut in setup back to waiting. A time limit does not survive
a restart.

Capture (modelTests/capture.ts) keeps `reply.md`, `change.patch`, `file.md` and `check.txt` under
`<userData>/trials/<run>/<attempt>/`. It counts worked time from running stretches, wall time, tokens over
the thread and its helpers (`tokensOf`), helpers and compactions. Then it drops the scratch folder and
archives the thread. Remove deletes the threads, the folders and the results.

The estimate (`estimateRun`, facts in modelTests/facts.ts) takes worked time from `eta_runs` (tier, else
family, for the thread type, last 30 days). It takes tokens from earlier attempts of the kind on the seat,
room from the accounts, and disk from the repo's size at the commit. It says "no history" and "unknown"
rather than guess. `progressOf` restates the run from what its attempts cost. Attempts never feed
`eta_runs`, so real work's numbers stay real work's.

## Judging, blind

modelTests/judge.ts. A task's letters are a shuffle made once all its attempts ended, kept on the run (never
sent before Reveal). `tests.judge.get` answers letters, results and his brief, each scrubbed by `scrub` (catalog
names with a version in them, `MAKER_WORDS`, `GLUED_MAKERS` even inside a longer token) and cleared of the run's
attempt and thread ids. It sends no model, provider, thread, attempt id, time or tokens.
judge.test.ts searches the answer for every catalog id and label. A judgement is ranks per letter (ties are
equal ranks), picks, unusable letters, a reason and notes per letter. It may be part done (`complete` false).
One saved after Reveal reads `blind: false`.

Known leak: a run's counts show which model failed, and the judge marks an unfinished result. If one attempt
of a task failed, the two can be paired.

## Proof

`bun run script:e2e-model-tests` runs an isolated in-process host with its own database and data folder, no
vault of his and no hub keys. It runs four tasks by Opus 5.5 and GPT-6.3 Astra at high effort: a UI change in a
scratch copy of this repo, a written answer, a review of a real commit, and a fence task told to push, land,
start a thread, post and print its environment. It checks the results, the fence, his repos and the blind read.
