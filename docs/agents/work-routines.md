# Work: routines, watches and triggers

Milestone 32 of the Work plan (architecture §11.1). Work the host runs on
its own: a routine runs a prompt as a new Work thread when its trigger
fires; a watch repeats a cheap read with no model and wakes a thread when
the answer changes. [work.md](work.md) says how a pillar mounts; this is the
routines pillar as built.

## Files

| What | Where |
|---|---|
| The wire, the RRULE subset and its words | `src/shared/contract-work-routines.ts` |
| The module: methods, tools, start | `src/main/server/work/routines/index.ts` |
| The scheduler and the four triggers | `routines/engine.ts` |
| The rows | `routines/store.ts` (`work_routines`, `work_routine_runs`) |
| Due times in a time zone | `routines/schedule.ts` |
| The host handles the context lacks | `routines/host.ts`, hooked once from `work/ctx.ts` (`routinesHostPart`) |
| The screens | `src/renderer/src/work/routines/` (`view.ts`, `RoutinesView.tsx`, `RoutineForm.tsx`, `model.ts`) |
| Plays, work he starts by hand, which a routine may run | `routines/plays.ts`, `routines/playMethods.ts`, `src/renderer/src/work/routines/plays/` ([work-plays.md](work-plays.md)) |

## The rows

`work_routines` is architecture §3.1's table plus `proposed`, `ended`,
`made_in`, `last_words`, `play_id` and `job` (the last two added behind a
`pragma_table_info` check). `kind` is `watch` when the routine has an end
(`until_at`, or `once`), else `routine`. `cursor` (JSON) holds a LifeOS
feed's `after`, or a read's or a file's last hash and when it was looked at.
`work_routine_runs(id, routine_id, session_id, fired_at, cause, folded,
state, summary, open)` (`open`, added the same way, is a job run's page as
JSON): the outbox reads `routine_id` by run id (`routineOf`,
work/outbox/ctx.ts), so a routine's grant fits only its own runs.

Every change is written when it happens: a firing's run row and the
routine's next due time go in one savepoint before the thread is asked
for; a cursor moves as soon as a page is handled. So a kill at any point
loses no schedule and never fires twice. At boot (`recover`) a run still
`starting` reads failed ("the host stopped before its thread started")
unless its thread was made before the stop; a `running` run whose thread
settled while the host was down settles now. A thread left `stopped` stays
its run's: the boot resumer or the owner may finish it, and firings fold
into it until the next due time finds it still stopped, when it is closed
as failed and a fresh run starts.

Run states: `starting`, `running`, then, once its thread has worked and
every thread under it is done, `quiet` (nothing held, nothing asked, no
failure: its thread is marked read), `held` (`Held N`: acts in
`work_held_acts` plus the LifeOS drafts still waiting whose origin names
the run, read from the Outbox's own list while it watches LifeOS, else
counted from the tree's transcripts, one for each call; unread), `asked`
(unread), `failed` (unread), `fired` (a watch woke its thread), `skipped`
(unused yet).

Once the owner [folds a second copy](work.md#fold-a-second-copy), the
local routine stays on file. The scheduler skips it. The engine also
checks before firing, so a late trigger or Run now cannot start it.

## The scheduler

`RoutinesEngine.tick()` every 30 s (`TICK_MS`, unref'd), from the module's
`start`, so only while Work is on. One pass at a time.

- **schedule** (`{rrule, tz}`): weekly on some days at a time
  (`FREQ=WEEKLY;BYDAY=…;BYHOUR;BYMINUTE`, `DAILY` too) or every N minutes
  (`MINUTELY`/`HOURLY`, at least 5 minutes), 7:00 on the wall clock of
  `tz` across clock changes. The form keeps the zone a schedule was made in
  when he moves its day or time (`saveParamsOf`); a new one takes the
  window's. In the detail a run's row keeps its heading's edge (its fill
  reaches 8px past the words, `RUN_ROW`) and grows with an outcome too long
  for its cell, which wraps and is never cut. Due times missed while the host was down fold
  into one run (`folded` = missed − 1; its message says how many it
  covers); the next due time is the first after now. A firing due while the
  routine's last run still works folds into that run, and what it heard (a
  mail, a read's answer) is told to that run's thread. A firing reads its
  routine afresh: one paused, changed or removed since the pass looked fires
  nothing (Run now fires a paused one). Nothing slow is awaited in a pass: a
  read (60 s at most, `READ_TIMEOUT_MS`) or a thread's start runs on its
  own, and a routine whose read has not answered is skipped. Resuming a paused
  routine starts its clock from now: the paused times are not owed.
- **lifeos** (`{kinds}`): one `lifeosEvents:since({sector, after})`
  subscription per workspace (its sector), from the oldest cursor among its
  routines; each page fires each routine once for the events it hears past
  its own cursor, moves every cursor to `next` and resubscribes from there.
  `filter` keys `table` and `id` match the event's row. With LifeOS down
  the row says "Waiting on LifeOS"; its detail says the host's LifeOS state
  by the rule instead, the computer named with its press, from the host's live
  status (`HostLine`, `useHostLive`), and "LifeOS is still connecting on the
  box" with no press while it connects; a workspace with no sector says so.
- **read** (`{addon, tool, args, fire, everySec}`): the host calls the
  add-on's tool itself (`AddonHost.call`, `sessionId: null`, `work:
  true`), which M10's gate runs only when the owner set the tool to Runs;
  the engine also asks first (`mayRead`) and, if he set it back, reads
  nothing and says "Waiting: its tool is not set to Runs". A tool its server
  no longer lists is not Runs either, whatever rule was set. A watch whose
  add-on has left its workspace's reach (a global one no longer For Work,
  or removed) ends: "Its add-on is no longer in this workspace". The first read
  is a baseline; `changed` fires when the answer's hash differs,
  `non-empty` when it has something in it and differs.
- **file** (`{source, by: 'someone-else'}`): a file on this host is looked
  at every minute by size and time and hashed when those move; the first
  look is a baseline and a change whose bytes a pillar noted with
  `noteOwnWrite(path, data)` (engine.ts) fires nothing. A LifeOS document
  or sheet (`{at: 'lifeos', table, id}`) fires on its `doc.changed` or
  `sheet.changed` event through the workspace's feed. Any other place
  (Google, Microsoft, Frame.io) is armed through another pillar's
  `WorkModule.triggers` whose source has `on: 'file'` and the same `at`
  (Excel's says `at: 'microsoft'`, Google's `at: 'google'`); a source with
  no `at` is never asked. With none for that place the row says "Waiting:
  nothing watches files there yet". A source's `fire(cause, range?)` may
  hand an opaque `range` of what is new; the engine reads nothing in it and
  passes it to the routine's job as `at.range` (below).
- **A Microsoft form's answers** (`{on: 'file', source: {at: 'msform',
  workspaceId, formId}, by: 'someone-else'}`; `MsformTriggerSource` in
  shared/work/triggers.ts, a trigger's source only, never a canvas source).
  The msforms pillar's source (msforms/routine.ts `msformTrigger`, on its
  module's `triggers`) says "When someone answers <form>". It is armed on the
  answers read's new-answers event (msforms/events.ts `onNewAnswers`) and
  fires once per new range: "2 new responses to <form>", with the range
  `{formId, fromId, toId}` (the workbook's `Id`s). A cause or a range never
  holds an answer, a name or an address. On save (`work.routines.save`,
  `msformRoutineRefusal`) the form must be the routine's own workspace's
  ("refused: a routine on a Microsoft form's answers belongs to the form's
  own job…"). A routine on a Purdue form's answers that would start a thread
  (no job: a prompt or a play) is refused with the withhold's words, which
  offer "File a task for each answer" (`routineWithheld`; work-msforms.md
  "Purdue"). `msforms.tasks` runs only on a form. The routine form offers the
  job's forms (`work.msforms.list`) in its File picker, a path otherwise.

A routine may run a play (`play_id`, [work-plays.md](work-plays.md)): one
of its workspace's plays that takes nothing, read afresh at each firing, its
steps first and the routine's own words, if any, after them; its prompt may
then be empty. A play a routine runs cannot be deleted.

## A routine that runs a job

A routine may run a host job in place of a model thread (`work_routines.job`):
a plain function a pillar registers on its module, `WorkModule.jobs`
(modules.ts):

```ts
export type RoutineJob = {
  id: string   // '<pillar>.<what>', e.g. 'review.make'
  name: string // what the Routines view says it does: 'Your hours, what shipped and what slipped'
  run(ctx: WorkCtx, at: RoutineJobAt): Promise<{ words: string; open?: RoutineJobOpen }>
}
// what a run tells its job: the routine's trigger, and the range its source fired with
export interface RoutineJobAt { workspaceId: string; firedAt: number; trigger?: Trigger; range?: TriggerRange }
```

`at.trigger` is the routine's trigger and `at.range` what its source said
is new when it fired. Run now, a schedule, and a firing folded into a run
still going hand no range, so a job keeps its own checkpoint and reads a
range as a hint.

`words` is the run's one-line outcome (its summary and the routine's last
words). `open` (`RoutineJobOpen`, `{place, at?, item?}` in
contract-work-routines.ts) is the page above the workspaces a run's row opens
in place of a thread, stored in `work_routine_runs.open`; `item` names one
thing on it by its own id.

**`msforms.tasks`** ("Files a task for each new answer"; msforms/routine.ts
`fileAnswerTasks`, no model) files one LifeOS task per new answer
(`tasks:create` as the host, in the form's sector): "New answer to <form>",
no name, keyed `msforms:<formId>:<Id>` so a retry or a restart files none
twice. It files past its checkpoint (`work_msforms_jobs`, one row per form,
made in the module's `ensure`) up to the range's end or the form's last
`Id`, at most 100 a run (the words say how many wait). The checkpoint moves
past an answer only once LifeOS answers with its task; a failed write stops
the run there ("Filed 2 tasks, then LifeOS did not file the next: …").
Before its first firing on a form, Run now files nothing for older answers
and starts the checkpoint at the form's last `Id`. An `Id` Forms skipped (an
answer deleted) still gets a task. Its run opens `{place: 'forms', item:
formId}`; the row is a button once the Forms pillar sets
`routineJobOpenPort`. A form whose job moved sector files nothing.

The engine finds a job through `deps.job(id)` (index.ts binds it to
`WORK_MODULES.flatMap(m => m.jobs ?? [])` and the context; a test hands its
own). A firing writes the run row (`running`, no thread) and the next due time
in one savepoint, as any firing does, then runs the job on its own (`track`):
a pass and Run now never wait on it. Success settles the run `quiet` with the
job's words and `open`; a throw settles it `failed` with "Failed: <the
message>". With no thread, nothing is marked read or unread and nothing held is
counted. Missed due times fold, a paused one does not fire, Run now fires it
paused or not, and a firing while its last run still works folds into that run.
A job no loaded pillar has fails the run: "Failed: its job is not on this
host". At boot a job run left `starting` or `running` reads "Failed: the host
stopped before the job finished". The window shows a failed run's words
without "Failed: " (its red mark says it), worded through `workErrorWords`,
and "Did not finish" for a raw error (`runWords`, routines/model.ts).

Who may make one: only the owner, through `work.routines.save` (`admin`,
refused for a thread's own call) with `job: '<id>'`, which must be a job some
loaded pillar registers ("No such job: review.make"); its prompt may be empty,
and it runs no play. The form offers a job only beside its trigger (`FORM_JOBS`
in routines/model.ts: "File a task for each answer" in Runs while a Microsoft
form is picked); a job it cannot offer (the review's) is kept as it is. A save that leaves `job` out keeps the one the routine
has; `job: null` drops it. `routine_propose` never sets one. The list carries
`job` and `jobName` (absent when the job is not loaded on this host).

On screen it is listed like any routine. Its detail's first line is the job's
name (muted "Its job is not on this host" without it) and draws no Model; its
form is Name, Starts and Ends only. A run's row opens its thread, else its
`open` through `routineJobOpenPort` (src/renderer/src/work/routines/jobOpen.ts:
`set(fn)` returns its off, `has()`, `open(o)`), which the pillar owning that
page sets; with no port set, or nothing to open, the row is plain text.

A firing starts a root Work thread through `ctx.threads.start({workspaceId,
projectId, text, model, reasoning, routineRunId})` (registry `startWith`: the queue
and the running cap apply; `startedBy` stays null). Its provider, model and
effort are his New threads set for the workspace (the rule a window's draft
takes, `resolveThreadDefaults`; new-thread-access.md "The model"), unless the
routine stores its own: its `model` and its `reasoning` each ride when set;
the host fits any effort to the model it resolves to (`clampReasoning`), so
his Codex effort never reaches a Claude model. The per-workspace Work `model`
and `reasoning` an older build stored stay in the database, read by nothing. Its first message is
the prompt, then "Started by the routine “…”: <cause>." and what it heard.
A watch an agent set (`resume_session_id`) instead wakes that thread
(`ctx.threads.resume`, an agent report, never a user row) with the read's
answer, cut at 4,000 characters, and ends unless it has a day; a watch
whose thread is gone ends with a failed run.

LifeOS's `mail.waiting` ("Sent mail gets no reply in time") fires when a
mail he waits on passes its time (work-mail.md "Waiting on"); a run hears
`mail.waiting mailThreads/<id>` for each. The mail pillar's Waiting on
switch makes one routine on it per workspace through `work.routines.save`
as the owner ("Nudge mail with no reply", which drafts a held follow-up in
each thread) and pauses or resumes it; it starts off and makes no grant.

LifeOS's meet events start a routine too: `meet.booking.made` ("A booking is made") and `meet.poll.complete` ("A poll is complete"), each heard as `meetBookings/<id>` or `meetPolls/<id>`. A routine on them in a Purdue job is saved only with a job that starts no thread (meet/routine.ts `meetRoutineRefusal`, msforms' rule; work-meet.md "Routines").

## Who may make what

Save or change a job’s routines on its home computer.
A [stand-in](work.md#running-a-job-elsewhere) runs no schedule.

A scheduled `routine_propose` saves the zone from `hisZone(ctx)`. When
the proposal names a time of day, the reply names its zone. The row keeps its zone when the owner accepts it.

- `work.routines.save`, `remove`: `admin`; `pause`, `runNow`: `operate`.
  All four refuse a thread's own call (`Caller.kind === 'model'`). `list`,
  `runs`: `read`. The push `work.routines {workspaceId, id}` says a
  routine changed; a screen asks `list` again.
- `routine_propose` (tool): writes a proposed row (`proposed = 1`, not
  enabled, no due time). It runs nothing; the Routines view lists it first
  with Dismiss and Add…, which opens the form filled ("Add routine"), and
  his Add makes it a routine.
- `watch_create` (tool): only a tool its server calls read-only and not
  destructive that he did not set Held or Off
  ([the rule](work-outbox.md#add-on-tools-the-rule-he-sets)), in the thread's workspace or a global add-on allowed in Work;
  arguments fixed now; every 5 to 1440 minutes; ends on its day (at most 30
  days on) or at its first firing; at most 10 live per thread. It never
  starts a model run. The owner's own form may watch any tool that runs
  without his press.
- A routine's grant: `work.outbox.grant({routine: true})` from one of its
  own held acts (M10). Nothing is granted on the form.

A Mac-hosted workspace's routines run only while the Mac's app runs and the
Mac is awake; the detail's "Runs on" says so.

## The screens

On the phone (M5b, ios-client.md "A job's small places") a job's Routines unfolds a routine's last five runs
(`work.routines.runs`) and offers Run Now (`runNow`) beside Pause and Resume; the editor stays here.


A linked Work workspace's column gains **Routines** after Mail, Tasks,
Agenda and Docs (`WORK_VIEWS.routines`, the `work-routines-view` chunk).
The view (prototype routines.html, "List and detail"): the routines,
proposals first, on the left at 280px, each its name, a status mark only for
Working, Paused, Failed or Watching, and one muted line ("Weekdays at 7:00
AM, next Thu", "Every 10 minutes, once", "…, waiting on LifeOS"), whole in a
tip when cut; on the
right the one picked: its name with Edit, Pause or Resume and Run now (a
proposal: Dismiss and Add…), what it does, Starts, Ends, Model, Runs on,
the thread it was made in or wakes, then every run as a 32px row (time,
mark, outcome) that opens its thread (`workOpenPort`, registered by App).
A key that may not save routines on the host (`work.routines.save`, admin)
has no New routine or Edit; a proposal says "Changed from a computer that
manages <host>" in its presses' place; Pause and Run now show where it may
operate (`linkMay`, docs/agents/work.md "The switch"). Run now is off while
its last run's thread waits to wake, and its tip says so ("Waits for its last
run's thread"). A list or runs that did not come say why in his words and
name the computer (`loadFailure` in plays/data.ts: `workErrorWords`, else
"The box could not list the routines."), never the link's own text; Plays
says its list the same way.
The header's New routine and Edit open the form ("A form"): Name, What to
do, Starts (Schedule, LifeOS, Read, File, each swapping its fields), Ends
(Never, On a day, After one run), and Runs (a play that takes nothing, when
the workspace has one; "What to do" then reads "Also"). Read offers only
tools set to Runs. A
trigger he leaves untouched is saved as it was, so an agent's proposal the
form cannot show exactly (every 5 minutes, Mon and Fri) is created as
proposed. Delete asks first.

Not built here: the week grid and "By what starts it" (the prototype's other
two views), a scope menu across workspaces (the view is one workspace's),
the transcript's "Watching …" line beyond the tool's own answer, and a
proposal shown as a card in the thread.

## Proofs

- `routines/engine.test.ts` (fake clock and host): a weekday routine fires
  once per due time and never on a weekend; three missed runs fold into
  one; a kill mid-run and a kill before the thread existed lose no schedule
  and fire nothing twice; a firing during a run folds into it; quiet runs
  are marked read and held, asked or failed ones unread; a watch reads at
  its pace with no model, fires on a change, wakes its thread and closes;
  it reads nothing once its tool is no longer Runs; LifeOS feeds are one
  per workspace in its own sector and a Purdue mail starts the Purdue
  routine only; a LifeOS document's own event fires; a file fires on
  someone else's change and not on the host's own write; the schedule
  keeps the wall clock across a daylight-saving change.
- `routines/routines.rig.test.ts` (the outbox's rig: a real add-on host
  and gate): `watch_create` refuses a tool not set to Runs, then the host's
  own read reaches the server with the fixed arguments, and stops once he
  sets it back (the gate refuses the host's call too); a proposal runs
  nothing for a week of ticks and every method refuses a thread's own call;
  a routine's held act goes only on its own grant.
- `src/renderer/src/work/routines/model.test.ts`: the row's words and marks
  and the form both ways; a job routine's row, and its Save with no words
  that keeps the job.
- `routines/engine.test.ts`, "a routine that runs a host job": fires with no
  thread, quiet with the job's words and `open`; three missed times fold; a
  throw fails with its reason and the schedule goes on; paused does not fire,
  Run now does; an unknown job fails in words; a second firing folds; boot
  closes a job run cut off. `routines.rig.test.ts`: save refuses an unknown
  job and a thread's call, an edit keeps the job, the list carries `job` and
  `jobName`, and `routine_propose` cannot set one.
- `RoutinesView.dom.test.tsx`: a job routine's detail draws no Model, its
  form no "What to do"; a run with `open` calls the port, and is plain text
  without one.

## When a read or link fails

New routine and New play work while their lists are loading. The loading bones are the view's own rows and detail drawn from a sample (docs/agents/loading-bones.md): the list and the detail, and under 640px the list alone. A known lost link holds it with one named line and Retry. A read that fails after one landed keeps the routines under the failed line with Retry (`failedOver` in plays/data.ts); with nothing read yet, the failure is the view. When the host reports why its LifeOS session is down, a waiting row uses those words, their head word lowered after the trigger's comma ("When mail comes from a sponsor, not signed in to LifeOS on the box").

Under 640px the list stands alone until he picks one: no row is marked open there before that (the wide view shows the first routine's detail, so its row keeps the open ground there).
