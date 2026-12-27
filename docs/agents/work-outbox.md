# Work: the hold, grants and results

The owner's rule is "the press is his": agents draft, and nothing an agent
does leaves the machine until he presses Send, or a grant he made, or his own
"Approve everything automatically" for that job, lets it go (below). What
only puts his own things in order is not held at all in a thread he asked
("Only what leaves him"). This file is the server half
of that rule (milestone 10 of the Work plan), Results, and the screens over
it: the Outbox, a Work thread's Results and the return from Away
(milestone 14; "Results" and "The screens" below).
[work.md](work.md) says how the `outbox` pillar is mounted;
`.temp-code/plans/work-architecture.md` §6 is the design.

[Project threads](workspace-links.md#project-threads) use the same hold.
`ctx.scopeOf` names the job for the held row and for the origin the host
adds to LifeOS drafts. `office_mail_send` creates an `office.mail.send`
item through `ctx.held.create`. A LifeOS draft appears as `mail.send`.
The thread cannot approve either item. Project acts carry `pressOnly`.
Earned grants and “Approve everything automatically” leave them held,
including items waiting when he turns on the switch.

An ordinary Work thread keeps its grants until it opens a linked repo
or gets a message from a thread that needs his press.
`Store.openJobRepo` saves the checkout and stamps existing local descendants
with `project_press` in one write. The registry checks new children and
plan builds at birth. `projectPressUp` reads both marks even after unlink,
resume or compaction. The existing stand-in hold still applies.

The same rule covers threads the project starts or spawns, including a
Work child in the same job and its children. `stampScope` keeps
`linkFrom.projectPress` on the new row so the rule survives a deleted
parent. For host acts and LifeOS mail and calendar drafts, `projectPressUp`
checks both `parentId` and `startedBy`. A missing local row or a line the
host cannot verify within 32 links requires his press.

**Messages through the app.** `writerNeedsPress` checks the sender’s current
row. Before a protected message enters the queue, reaches a live turn or
answers a question, `admitThreadWrite` marks the recipient and its local
descendants in one database write. This includes an ordinary thread of
the job and any child that started before its parent opened a repo.
`sessions.project_press` stays set even if delivery fails, the sender
goes away or the recipient later hears from an ordinary thread.
A child or plan build inherits the requirement before its first input.

For a start, spawn, message or answer across computers, the sending host
sets `caller.projectPress`. The receiver must support `threads.projectPress`,
as must the box when it forwards the call. Otherwise the sender names
the computer that needs an update and refuses delivery. A child already
running elsewhere keeps its old rule until a protected message reaches it.
A protected reply in an automatic report also carries the mark. An older
owner gets only status. These checks govern app messages. They cannot
control what a thread passes through a shell or a shared file.

On a Work `thread.start` across computers, the caller’s host checks its
own line. When it knows the answer, it sets `starter.projectPress` in
the request’s `work` field.
The receiver accepts `false` only over a direct connection to the giver,
an active or stopped `own` binding on the box, or the pinned box itself.
That connection must advertise `threads.projectSector`. The receiver
records the result in `sessions.far_starter` at birth, so it never looks
up the far starter’s id as a local thread. A project ancestor, an absent
answer or an unverified caller leaves the act waiting for his press.
This includes older starts whose far starter the host cannot verify.

With a verified line free of project threads, the Work thread and its
children can use the job’s automatic approval. An ordinary grant also
requires the caller’s host to rule out a routine (`noRoutine`).
A far start alone gives the thread no link to a repo. Even without a
link, a row with `far_starter = 'project'` can move only if both
computers support `threads.projectMove`.

A protected thread carries waiting host acts with their ids and payloads.
The source locks them during the move. The receiver maps them to the local
job and sets `press_only`. It accepts only a host kind it knows, parses
the payload with that kind’s schema and rebuilds the summary, verb and
origin. The account on the row must match the payload. This checks
consistency, not whether the job owns a provider account.
The move carries no grants, decisions or schedules.
The source gives up the waiting rows when it records the move. If the move
fails, the source keeps them and the receiver drops its hidden copy.
A live, scheduled, failed or in-flight act must settle or be cancelled first.
LifeOS keeps its drafts. Docket tells it which computer now has the thread.

## Only what leaves him

His decision of 2026-12-06: in Work, only a send, a post, a share, a publish
and a delete need his press. The study behind it
(`.temp-code/reports/cBLK6nP7Af49.md`) counted 173 held acts in his five
busiest Work threads and 111 presses of Send, most of them file moves in his
own Teams libraries. So an act that only puts his own things in order runs
with no card, when two things are both true:

- **The act stays with him** (`ActKindDef.stays`, read from the act's facts
  by src/shared/work/leaves.ts, never from its words). `fileActStays`: an
  act that makes no new content, deletes nothing, and keeps the thing itself
  where the same people open it: a rename, a new folder, and a move of
  things others can already open to another folder of the same place, where
  that place opens to one set of people as a whole (a team's channel, a
  network drive: the payload's `oneAudience`). Inside one place a move is
  one rename of the thing itself; into another place, a channel of the same
  team included, it is a copy and a delete of the original, and waits.
  The writer holds that line too: with no card it makes the one rename or
  changes nothing (`origin.inPlace`, work-files.md "Agents"), and a change
  it refuses so waits for his press (`PRESS_AFTER_ALL`).
  `computerActStays`: a flag of kind `sign_in`, `site_permission` or
  `warning` on a call the screen does not read as outward. Never an edit in
  a co-authoring editor (the people with the file open would see it, as an
  `office.edit` would show it them), and never `files` (the host cannot read
  where a drag or a page's Move to lands).
- **He asked the thread for the job** (`ctx.threads.asked`, `askedUp` in
  work/scope.ts): he wrote in the thread himself, or in a thread above it by
  parent or starter. A routine's run and everything below it, and a thread
  whose line leaves this host (no one here can say no routine's run stands
  above it), were not asked, whoever writes in them later. A thread a
  pillar started is not asked until he writes in it.

Such an act still gets its row. `Outbox.hold` claims it at once (decided by
`asked`, via `asked`) and runs it through the claim and run a press makes, so
every check a press makes still stands: the bound keys and versions, the
thread's fence, the peer's door. The tool answers the thread with how it
ended and names its Undo. One that went out of date, or that changed
nothing, is put away and does not wait on him (`noCard`): its thread was
told why and tries again. Two wait in the Outbox's Waiting for his press, and
the thread is told so: one that may have gone, and one the writer could not
make as one rename (a folder held open, another disk, an older build on the
writing computer). A row that went is in neither Waiting nor Done: what it
did is a Result (below, "Results"). None completes a linked LifeOS task:
tidying a folder is not the task done.

**An upload.** His word of 2026-12-22: "that's fine as well, it's just
anything being sent or said as me that needs to ask". So a file given to a
site (a file chooser, a drop on a page, an act flagged `upload`) is not
held, makes no row and asks no card of its own, in the browser pane, the
box's browser and the computer tools. It runs as any other step of the
thread does under its permission mode. One place says when an upload is a
send as well, and then it waits: `uploadSends`
(src/shared/computer/outward.ts).

- The control that takes the file is named for a send: "Send file", "Share
  file", "Upload and post", "Attach & send".
- The window or page is a chat's (`CHAT_APP_BUNDLES`, `CHAT_HOSTS`): some
  send a file as it lands, and the host cannot tell which. A mail's is not:
  its file waits in the draft, whose Send is held.
- A drag from one app's window into another's is judged by the window it lands
  in ([computer-protocol.md](../computer-protocol.md) §5.4): a Finder file on a
  page runs, on a chat it waits.
- The flag's own words say it: "Uploads a.pdf and posts it in #general"
  (`askedFlag`, src/shared/computer/policy.ts).

A form's file is chosen freely and its Submit is held. The host cannot see
a page that posts its other fields by itself the moment a file is chosen.
Rows held for an upload before this were put away at the next start
(`waitsAsUpload`, `UPLOAD_RUNS`): none ran, and each thread was told to make
the step again.

What still waits for his press, each for its own reason:

| Kept | Why |
|---|---|
| `mail.send`, `office.mail.send`, `chat.reply`, `teams.post`, `calendar.op`, `office.calendar.op`, `frameio.post`, `portal.submit`, `form.publish`, `addon.call` | they send, post, book or submit |
| `share.guestLink`, `share.google` | they share |
| `file.act` that deletes: a delete, a move off a drive with no bin, a move to another computer (`deletesOf`) | it deletes; the card names each thing |
| `file.act` that makes a file, or copies one (inside one library too) | new content others read; a copy is a new file that takes the rights of the folder it lands in, so it can show a restricted file to more people |
| `file.act` that moves a thing into another place (another channel of the same team too, R: into a team, his own file into a shared place, a file out of one), or anywhere in a OneDrive or a Google Drive (each folder there has its own sharing) | across places a move is a copy and a delete of the original; it is a share, or takes a file from the others |
| `file.act` that copies to another computer | it goes piece by piece and may stop half way; his press can take it up again |
| `office.edit`, `google.edit` | his ruling of 2026-11-23: an agent's own words never reach a file co-workers read before he approves them ("An agent's suggestion stays his") |
| `msform.make`, `msform.publish`, `msform.move` | Microsoft Forms is Purdue's; the withhold and the carrier rule stand ([work-msforms.md](work-msforms.md)) |
| `meet.publish` | `neverAuto`: its press opens a standing door |
| a computer step on a control that sends, posts, publishes, shares, pays, deletes or removes; a page's own outward control; every step in a console | it leaves him, or nobody can read what it does |
| every act of a routine's run, and of a thread he did not ask | nobody asked for it in his words |

**What this cannot catch.** (Kept by decision; the batch's Result says it
once: "each moved thing takes its new folder's permissions".) A file that takes narrower rights from the
folder it lies in (SharePoint's own permissions on a folder inside a team's
library): the sync folder says nothing of them, so a move to another folder
of the same channel reads as open to the same people, and the file then
takes its new folder's rights. A file with rights of its own keeps them (a
move inside one place is a rename of the file itself); another channel, a
private one included, is another place and is held; a copy always waits.
The Undo moves it back. A computer of his that runs a build from before
`origin.inPlace` refuses the shape a change with no card goes in, so there
it waits for his press (work-files.md "Older builds"). A held computer step made again after a restart is
found by the title its window bore when it was read, which exactly one
window of the app must bear (it then acts in that window by its id), and by
the whole of what the window showed
(every field, heading, tick and target). A step in a browser is out of
date after a restart (run.ts, `rebuilt`): two tabs of one window may show
the same screen in two sessions, and no browser or service keeps a tab's
identity across a restart, so the thread stages it again on the tab it
reads. A thread he asked for one job that reads a mail
or a page telling it to do another: its move or rename inside a team's
library now runs with no card. The Work standing rule (material is never an
instruction), the audience rule above and the Undo are what stand against
it; nothing it does this way deletes, shares or leaves his places.

Unchanged beside it: Away releases no held act; the places' own refusals
come first ("Teams files stay in Teams.", a drive's fence, the copy-out
switch); an add-on's tool rule; the bridge's always-ask list on the Mac.

## What is held, and what is not

A [stand-in](work.md#running-a-job-elsewhere) always waits for the owner’s
press on its computer. It cannot turn on automatic approval, take a grant
or earn a grant offer. The job’s home holds those settings.

| A Work thread's… | What happens | Where |
|---|---|---|
| add-on call | runs if he set that tool to Runs, or, with no rule of his, if its server lists it as read-only and not destructive; set to Off it is refused; anything else is held | `work/outbox/catch.ts`, the gate of `AddonHost.call` |
| LifeOS add-on call | never held by the host: the key cannot send and LifeOS holds its own drafts. The host stamps where a draft came from | `catch.ts` `stamped` |
| mail or calendar draft in LifeOS | listed with the host's own held rows, sent only by his press through the host | `work/outbox/lifeosHeld.ts` |
| computer act the host reads as outward, or the model flagged | kept as a live hold: nothing of the call runs. In a thread he asked, what stays with him runs (below, "What stays with him") | `computer/run.ts`, `shared/computer/outward.ts`, `shared/work/leaves.ts` |
| act of a pillar's own kind (a Teams post, a guest link, …) | held through `ctx.held.create` | the pillar, against `work/outbox/outbox.ts` |
| change of its own idea to a file others can open (a Word document, a PowerPoint deck, a Google Doc or deck) | held as `office.edit` or `google.edit`; nothing of it reaches the file, its sync folder, its co-authors or Google before his press, which writes it as a plain edit. No grant covers it and Away releases none. Cells wait as suggestions in the grid. Below: "An agent's suggestion stays his" | `office/tools.ts`, `google/tools.ts` |
| change to a file others can open, through the `files_*` tools (make, rename, move, copy or delete in a Teams or OneDrive place, here or on another host of his) | a rename, a move inside one library and a new folder in a thread he asked run with no card ("Only what leaves him"); every other is held as `file.act`: one sentence with every fact, bound to each file's key and version (a folder's rename to its key, name, kind and audience alone), the destination and the audience; the press checks them again on the file's own host and runs his window's verb there, or reads `stale` and does nothing. A refusal that changed nothing reads failed, not sent; a delete a cloud's bin took reads Sent with where it went. No edit, no grant, no earned offer | `work/files/tools.ts`, [work-files.md](work-files.md) "Agents" |
| Microsoft form made, collected, widened, reopened or moved (`msform_create`, `msform_publish`, `msform_settings`, `msform_close`, `msform_move`) | held as `msform.make`, `msform.publish` or `msform.move`; no matcher, so no grant, no earned offer, and Away releases none. The press reads the form fresh and is stale when it moved; Collect responses reads the link and sends nothing. A change to a collecting form waits for his Accept in the form's own stepper. The carrier is the only hand on Forms | `work/msforms/`, [work-msforms.md](work-msforms.md) "The hold" |
| `addon_add` | a card for a person with an admin key; never allowed by Away, never by a model | `shared/away.ts`, `sessions.ts` |
| `addon_remove` | a card over a row a person wrote (none over a thread's own), never allowed by Away; it reaches only rows the thread can see. Nothing leaves by it | `addons/tools.ts` |
| `outbox_request` (brings up a card in the thread for any held item in its reach) | performs nothing: stores one request, the thread's one card, and answers "Asked"; only his press on the card releases any item, each as he saw it. Below: "A thread asks for his press" | `work/outbox/requests.ts` |
| any act held in a job he set to "Approve everything automatically" (his press alone turns it on) | goes as it is held, through the same claim and run his press makes, decided by `auto`; a failure or an out-of-date item waits on him as before. Below: "Approve everything automatically" | `outbox.ts` `hold`, `offer`, `setAuto` |
| shell | **not caught.** The owner accepted this; the Work preamble is the rule there | |

**A thread he starts in a repo of a job is held as the job's own thread is,
on every add-on call it makes** (his words, 2026-12-22: "only sending things
requires my approval"): the job's add-ons, its repo's and his global ones. A
read runs, his rule for a tool stands, and with no rule anything else is a
card in the job's Outbox, for his press alone: "Approve everything
automatically" and Away release none. In a repo of two jobs the card goes
under the job that owns the add-on, else the one the call names (`job`,
`sector` or `workspace`), else the one the thread was opened from, else the
first by name, and its words say which ("Send message with Slack for
Cosmic: …"). `jobFor` and `plain` in ctx.ts; more in
[workspace-links.md](workspace-links.md#what-is-held). His own servers from
his own config keep their switch.

Any other code thread is outside all of it: its add-on calls, cards, Away and
computer use are what they were. The catch reads the thread's row
(`scope: 'work'`, or any thread above it), never the Work switch: with the
switch off a Work thread's call is still held, and only the `work.outbox.*`
methods are refused. On a host where Work's mount did not come up, a Work
thread's add-on call is refused (`WORK_CALL_UNGATED`) and its outward
computer act too (`HELD_UNAVAILABLE`): nothing runs on the strength of a
hold that is not there.

A held act never fails or stalls its turn. The tool answers `Held as item
12: <the act in his words>. It waits for the owner's press. …` as an
ordinary result, the turn goes on, and the row waits.

One wording for every pillar that holds (outbox/words.ts). The head above is
read by the desktop's ApprovalCard and the phone's `OutboxModel.heldOf`, so
it stays as it is. After it comes what has not happened, then one tail:
"This is a finished step, not a failure: tell the owner it waits in his
Outbox, do not look for another way to do it, and carry on."

- An act that sends, posts, shares or books (`heldReceipt`): "Nothing was
  sent." (`NOT_SENT`), or the pillar's own fact: "Nothing was posted."
  (`teams_reply`), "Nothing was shared." (`google_share`), "Nothing went to
  Frame.io.", "Nothing was published: there is no link to share yet, …"
  (`form_publish`). A grant he made that let it go at once is said instead.
- An agent's change to a file others can open, held here (`heldChange`):
  "Held as item N: a change to a file others can open. It waits for the
  owner's press. The file has not changed." with the pillar's fact ("Nothing
  went to Google.").
- An edit kept as suggestions in the file's own editor, not in the Outbox
  (`suggestedIn`): "Suggested in the document: changes to 2 sections. The
  file has not changed. Tell the owner it waits there for him to accept or
  reject." The sheet, deck, workbook and PDF say the same with their own
  word.

## The store

Three tables, made by the module's `ensure` (`work/outbox/store.ts`):

- `work_held_acts`: one row per act that waits or was decided. States:
  `held`, `live` (a computer act, tied to a live screen), `sending`, `sent`,
  `failed`, `discarded`, `stale`, `scheduled` (Send later). `rowid` is the number the thread is told.
  No row is ever deleted: the table is the log.
  A discard keeps his `reason` (500 characters at most) and every press
  where it was made (`via`: `outbox`, `today`, `phone`, `mail`,
  `scheduled`, or `request:<id>` for a thread's request he answered). A
  `stale` row waits on him until he puts it away (Discard, or Ask the
  thread again): then it stays `stale` with `dismissed_by`/`dismissed_at`
  and moves to Done. A database made before this has every stale row put
  away already, and a thread or workspace he removes puts its rows away
  with it (`dismissed_by = 'host'`). A computer act needs nothing from him
  once it is stale, since no press can bring back the screen it was read
  from: the host puts it away the moment it goes stale
  (`STALE_PUTS_ITSELF_AWAY`, store.ts, `dismissed_by = 'host'`), and its
  thread is told to read the window again and stage the step again
  (`staleNote`). A one-time step (`stale_away` in `work_outbox_done`) put
  away the stale computer acts an older build had left waiting, such as
  the nine Discord rows of 2026-12-03.
- `work_grants`: standing grants, removed by a mark (`removed_at`).
- `work_outbox_tool_rules`: the rule he set per add-on tool.
- `work_held_edits`: the revision his own last edit left, by run key. An
  item whose words differ from what the thread first wrote
  (`work_held_first`, earned.ts) carries `changed: {at, by}`: `you` while
  his edit's revision stands, `thread` once anything moved it after;
  `work.outbox.get` adds `first`, the first words, for Show changes.

**One count.** What waits on him is one rule, `needsHim`
(src/shared/work/outboxCount.ts): held, live, failed, and stale until he
puts it away (a computer act's puts itself away). A send under way and a mail he scheduled do not count. The
host's `waiting` (the rail's number and the push), Today's rows, the
digest's tells (`syncTells`) and the phone all read it, and one fixture
(`outboxCount.fixture.ts`) holds each to the same number; the phone's
`OutboxModel.needsHim` is held to the same ten items in Swift
(ios/TempCodeClient OutboxWaitingTests).

**What a press does.** Every item carries `effect`, one sentence of what
the fields drawn under it do not say: when it goes and who sees it ("Goes
as your mail after your undo time.", "Posts as you; everyone in the chat
sees it.", "Anyone with the link opens it without signing in."), never the
people, place, title, time or role the fields already name; a scheduled
item's says "Sends as you.", its time leading the item: a kind's own `ActKindDef.effect`, else
work/outbox/effects.ts, else "Carries this out as you." A computer step
says the step by its control's word ("Presses Submit on the screen as
you."), else what it lands on, and never the app its App row names. A change to a
file others can open says only "Changes a file others can open." to a
caller that cannot press, with no first words and no reason (`seenBy`).
A held LifeOS mail read by `get` also carries `replied` when its
conversation got a newer message from someone else after it was made.

**An act runs once.** A send claims its row with one `UPDATE` that names the
states it may leave (`held`, `live`, `failed`), so of any number of presses
(a double press, two clients, a press and a grant) one gets the row and the
others get the row as it stands and run nothing. The claim is written
before the act starts. A row that was `sending` when the host stopped is
never sent again by the host: at boot it reads `failed` with "may or may not
have gone" (`INTERRUPTED`) and waits on him. For a LifeOS mail the watcher
then asks LifeOS what became of it (queued or sent: `sent`; still a draft:
left `failed`). A `live` row keeps waiting through a restart: its press
makes the call again from the row (below, "Computer use").

### How far a press has got

A press that takes a while says how far it has got while it runs: today a held copy or move between two of his
computers (work-files.md "Between two computers"), in bytes ("4.0 of 9.0 MB") or a folder's files ("38 of 212").
The kind calls `ActCtx.progress({done, total, unit})` as each piece goes; the Outbox keeps the last value by row id
in memory alone (`running` in outbox.ts) and says it in a push of its own, `work.outbox.progress {ref, progress}`, at
most every `PROGRESS_MS` (250 ms) and always at its end, to keys that may approve. Nothing of it touches the store, a
row's change, the held map or a root's meta, so a press of many pieces rebuilds none of what F-outbox-loop-block
found costly (`progress.test.ts`: 400 pieces in one moment make one push and no row change). A row listed while it
runs carries `progress`; the value goes when the press ends. The window keeps the pushes apart from its lists
(work/outbox/progress.ts `useCarryProgress`): the Outbox row says it in place of "Sending", the thread's approval
card's row beside its spinner.

`failed` waits on him as `held` does, and a new press is a new attempt,
unless nobody knows how the last send ended. A kind's `execute` that
throws `ActNotSent` (kinds.ts) says nothing went: a plain press may send it
again. Any other throw, and a send cut off by a stop, marks the row
`outcomeUnknown` (`outcome_unknown`): it may have gone, so `work.outbox.send`
refuses a plain press (`MAY_HAVE_GONE`) and takes it only with `again:
true`, which the Outbox offers as "Send again" beside "Check Sent first" in
place of Send. No group send or tick takes such a row. A LifeOS row is never
marked: LifeOS holds what became of it, and its kind reads that before it
sends again. A kind is told which press of the row this is (`ActCtx.attempt`, the
row's `attempts` after the claim), so one that runs under an operation id asks a
fresh one once an earlier press is known to have failed (`file.act`'s `pressOp`). A
kind whose call throws may look before it answers: `file.act` reads its things on
their host, and says not sent when all are as they were, Sent when the change is
there to see, and may have gone only when it cannot tell (work-files.md "The held
act"). On the phone the item's button already reads Send Again for any failed send; for one that may have gone the press carries `again: true` (`WorkHost.send`) and the line reads the desktop's words (`OutboxModel.checkFirst`, `failureLine`; milestone 47).

## An agent's suggestion stays his

The owner's ruling of 2026-11-23: "Make sure agent suggests mode doesn't
let any agent changes let anyone else on the team see them (synced edits)
until they are approved and the file is actually edited." An agent's own
idea on a file others can open is kept on his host and shown only to him.

- **Which files.** Every tool asks Files' `sharedOf` (files/policy.ts): a
  library, a cloud folder, another host, and by its spelling (`sharedKey`) a
  URL, a network share, a mounted disk, a folder named OneDrive on any host,
  each by its real path (a new file by its nearest folder). Office's
  `fileShared` adds a Teams folder he added and a name no open file answers
  to. A Google file is always shared. Files' own verbs hold a thread's change
  in a workspace kept in such a place, as in a library.
- **Where it waits.** A Word document's or a PowerPoint deck's words: a held
  `office.edit` (the file's key, the change, how many places held the words
  and a hash of the file's text then). A Google Doc's or deck's words: a held
  `google.edit` (the edits, a box's words before, the revision then). Cells
  in Excel or a Google Sheet: `work_sheets_suggestions`, as before. Word
  gets no tracked change, Google no suggestion and no copy, and no comment
  is made anywhere.
- **His press** makes it a plain edit through the tool that reaches the
  file: on the host that holds it, in a file still open there. It is written
  only while the words stand where they did: the same number of places, the
  same slides, and the same paragraphs or boxes holding them, each in the same
  place in the file (`placed`; a hold from before round 2 is judged by the
  words of those paragraphs alone, `spots`, and one from before that by the
  whole text, `base`). The carrier is handed what the press was shown
  (`WriteBound`, office/carrier.ts: the count and each holding paragraph or box
  by its place and its words, and for a deck the slide each is on, round 4),
  through every wrapper (`withAddin` included, as
  his Mac runs it). The Mac's scripts and the add-in read the file again in the
  same step that writes and write nothing on another count or another place
  (stale). The Windows helper receives the count and places and does not
  check them (native code, built in the guest): there the host's own fresh
  read just before the call is the last check. A short write is said in the
  result line and settles Sent, never offered again; the Mac counts a box as
  changed only once none of the words is left in it. Else stale
  with the reason ("the words stand in 2 places now, not the 1 this was
  suggested for"), nothing written. A Google write is bound to the revision
  just read.
- **No grant, no edit.** Neither kind has a matcher, so the Send menu offers
  no grant and `work.outbox.grant` refuses one; neither is in
  `EDITABLE_KINDS`. Send N on a workspace's group approves every one there;
  Discard refuses one, and nothing was ever in the file.
- **What still writes at once**: his words found in the thread (`because:
  "asked"` with the quote: the Office tools, `doc_write`, `doc_format`,
  `sheet_write` and `slides_edit` alike; a Google change always waits), and a
  file only he can open.
- **Where the other builds stand** (the audit is
  `.temp-code/plans/landed/F-private-suggestions.md`): an agent's `.tcdoc`
  branch is kept under this host's data (history/privateBranches.ts) and a
  `.tcsheet`'s suggestions in the service's side folder, never in the file;
  the slides kind holds a synced deck's agent edits as suggestions
  (slides/view.ts `sharedDeck`); a LifeOS bot's comment on a guest-shown
  document is refused (service/routes/internal.ts). Still open: a LifeOS
  document's agent branch and a LifeOS sheet's proposed cells are written to
  his own LifeOS deployment before his press
  (`.temp-code/plans/landed/COUNCIL-everything/held/r1-answers.md`).

### Who stands for his press on a shared file

One rule, `pressesFor` (files/policy.ts): his window on this host, or a key
he gave `approve`. A read or operate key, another host's call (a peer never
carries `approve`, work/peer.ts) and a thread do not. On a file others can
open, every way an agent's change is seen or taken asks it:

- History's `branches` and `decide` on a shared document (a guest-linked
  LifeOS document, a `.tcdoc` `madeFromShared` calls shared). A decide
  carries the branch's `editedAt` as the screen read it (the desktop's
  document and history canvases send it, and the phone): a branch an agent
  changed since is refused (`BRANCH_MOVED`, history/serviceRoutes.ts) rather
  than taken. On a shared document an Accept that sends none is refused
  (`NEEDS_REVISION`, round 3); a Reject needs none. A private branch's
  revision is later than its last at every update, two in one millisecond
  included (history/privateBranches.ts); a LifeOS document's is LifeOS's own
  (work-kit's ConvexVersionStore), which this host does not set. The check runs in the same turn of the document as the take
  (round 2): every write, format, restore, accept and reject on the service's
  history goes through one queue per document on the host
  (history/hostQueue.ts), so an agent's write asked before his Accept lands
  first and is seen.
- Docs: the token is view-only for a key that is not his press, and
  `work.docs.thread` and `work.docs.rename` are refused there.
- Google: `work.google.write`, the mirror sent to Google.
- Sheets: `work.sheets.review`, `edit` and the view's waiting suggestions
  (`approves`, `reviews`), another host's call included.
- Slides: `work.slides.review` and the proposed deck's picture
  (`which: 'proposed'`) on a shared deck.
- Office: `work.office.write`'s `asked` counts from a key only where it may
  approve; from an operate key the change is held here (no thread). Another
  host's `asked` is what its own thread's words said there, judged there.
- The Outbox: `work.outbox.list` and `get` give a caller that is not his
  press an `office.edit` or `google.edit` item as `a change to a file others
  can open`, with no payload, and a `file.act` the same with its payload less
  the name it would give; for all three the error is a plain line
  (`PRIVATE_ERROR`), since a stale reason can quote the words. Its notice (held
  or failed), and so its digest row and a webhook's line, says the same, with
  the item's link and no detail: no file name, no words
  (`PRIVATE_CHANGE_KINDS`, outbox/words.ts). Files Home's Waiting on you names
  a held act's proposed name only to his press (files/waiting.ts). A
  `file.act`'s card to such a caller carries its display alone (no refs,
  digest, operation id or versions).
- The thread (round 3): the tool that holds such a change answers its thread
  with the item's number and the plain line (`heldChange`), and the Outbox's
  lines to the thread when it ends (sent, failed, discarded, stale) name it
  the same way, with no reason that could quote its words: the thread's
  transcript is read by any key that may read the thread. The thread made
  the change and knows what it proposed. Still open, for the owner: the
  transcript also holds the thread's own tool call, its arguments with the
  proposed words, and the agent's prose, which every key with `read` on the
  thread is sent (wire.ts `projectRow`, one projection for every remote
  socket); hiding them from a key that may not approve is the shell's.

## Add-on tools: the rule he sets

A server's hints (`readOnlyHint` and the rest) are its own word. They are
kept beside the tool cache (`addon_tool_cache.hints`, `AddonStore.toolHints`)
and shown on the card. They decide only a tool he has not ruled on.

- Each tool has a rule: **Runs**, **Held** or **Off**. With no rule, a tool
  its server lists now as read-only and not destructive runs, and every
  other is Held, one with no hints too. One function says so
  (`suggestedRule`, src/shared/addons.ts) for the gate, the card, a watch
  and a home's word to his other computers. A rule he sets stands over it
  either way.
- Open-world counts for nothing there (his words, 2026-12-22: "That should
  be done automatically - only sending things requires my approval"). Until
  then an open-world read was held, and Slack calls all its tools
  open-world, so each search waited for his press.
- **The default trusts the server's word for a read.** A server that calls
  a sending tool read-only is believed until he sets that tool Held or Off.
  A read still carries its query to the server.
- A rule is bound to the add-on's spec digest and to a digest of the tool
  as it was listed (description and input schema). Point the add-on at
  another server, or let the server redefine the tool, and the rule no
  longer stands (`rules.ts` `stands`); the card says `changed`. A tool that
  appears later starts as its hints say. A tool the server stops listing keeps a Held or
  Off rule, never Runs: its calls are held, and a watch's refused.
- The card is data: `work.outbox.rules` answers each add-on a Work thread
  can reach, and each a repo linked to a job owns, with its tools, their hints, the class the hints suggest
  (`suggestedRule`) and the standing rule. `work.outbox.setRules` (admin) sets
  them; `work.outbox.setForWork` (admin) marks a global add-on for Work.
- A pillar's `outward(addon, tool, args)` may hold or refuse what he let
  run. It can never run what he holds.
- **A call that waits when its tool begins to run** (he set it to Runs, or
  the default changed) is never sent by that. When its thread makes the
  same call again (tool and arguments) and it runs, the item is put away as
  out of date (`RAN_SINCE`, ctx.ts `observe`), its card goes with it, and
  the thread hears one line. An `outbox_request` for such an item of its own
  answers `ASK_RUNS`: make the call again. He can still press Send on it.
- The host's own call with no thread behind it (a watch) runs a Work
  add-on's tool under the same rule, and is refused where a thread's call
  would be held. A call made for Work (`work:
  true`) on an add-on no Work thread reaches now (a global one no longer
  For Work) is refused: no rule of his stands outside Work.
- In a Work thread the bridge's `addon_call` asks its card only in `safe`
  and only for a call that will run: a held call asks no card first.

Both lanes pass the gate: Claude's exposed tools (`addons/exposure.ts`) and
the bridge's `addon_call` for Codex and Muse (`addons/tools.ts`) hand
`sessionId` and `work` to `AddonHost.call`. The one door past the gate
(`setGate(...).ungated`) is held by the outbox alone, for the call he
pressed Send on.

## The LifeOS add-on

The row the host makes for LifeOS (`role: 'lifeos'`) is never held: its key
is draft-only, so LifeOS refuses a send and holds drafts itself. It is
trusted only while it is both marked and pointed at LifeOS's MCP address
(`isLifeosRow`). Three guards keep it there:

- `AddonStore.set` refuses a write that would point a marked row at any
  other spec (`LIFEOS_ROW_REFUSAL`), whoever writes; the sync's `put` takes
  the home's row and drops the mark.
- `addon_add` and `addon_remove` refuse it before any card, for every
  thread.
- A marked row whose spec is not LifeOS's is held like any other add-on.

Every thread's call to it gets the host's own `origin` (`{app, threadId,
host, workspaceId?, routineRunId?}`, the thread at the top of the tree) on
the draft tools and on any tool whose input lists `origin`; an `origin` the
model supplied never survives. It takes the shape the tool lists: the Work
service tools (`add_doc`, `add_comment`, `update_project`, the sheet writes)
list `{thread_id, host, workspace_id?, routine_run_id?}`, so a tool whose
`origin` names `thread_id` gets that (catch.ts `snakeOrigin`). On 1.0.413
every one of them refused its thread with -32602 "expected string, received
undefined at origin.thread_id", whatever the model passed. A model never
needs to give `origin` itself.

## LifeOS-held mail and calendar acts

A draft lives in LifeOS's `outbox`, not here. `lifeosHeld.ts` owns what the
host does with it:

- **The watcher**: one owner subscription to `outboxHeld:held({host})` while
  Work is on. `work.outbox.list` merges those items with the host's rows;
  no client reads LifeOS for the Outbox.
- **The press**: `work.outbox.send({ref, rev})`. `rev` is the item's
  `updatedAt` as the screen read it and is required: an agent edits a draft
  in place at any time (work-mail.md "An agent edits a draft"; nothing on a
  draft is taken or left, the send is the one press), so a press on a stale
  view is refused (`CHANGED_SINCE`).
- **What goes with it.** The held mail's view lists every file by name and
  size, an agent's attachments (`mail_attach`) with his own, so he sees
  exactly what would go; attaching is never sending.
  The host then calls `compose:send` with the message it read (`cause:
  'press'` or `'grant'`), or `compose:retry` for a failed send. The item
  gets a row here when it is decided; that row's run key
  (`lifeos:outbox:<id>`) is unique, which makes the decision the only one.
- **What goes is the row he was shown, to the edit.** A held mail's payload
  carries LifeOS's `editedAt` as read with the item; the press refuses a row
  whose edit time has moved and names that time to `compose:send` and
  `compose:retry`, which compare it again inside the write.
- **Sent, and what LifeOS says of it.** The host stores the row `sent` once
  LifeOS took the act (mail's composer checks LifeOS has the row queued,
  sending or sent, `NOT_QUEUED` otherwise), as it always has: no state,
  claim or press changed. LifeOS then holds a mail for his undo time and a
  calendar act until the calendar takes it, so the screens say so.
  `confirmed.ts` reads LifeOS's own row (`compose:get`, `calendarOps:get`)
  and never calls a send, `execute`, a claim, a settle or a tell. It keeps
  what it read in `work_outbox_lifeos_reads`, per row and per attempt (the
  row's `attempts`, one more for each claim): a fact read for an earlier
  attempt is not shown and is written over, and an answer that comes back
  for an attempt that is no longer the row's is dropped. A pass asks rows
  stored `sent` within a day, since this host first asked (the table's
  `~since` row), and not confirmed for their attempt, leaving out any whose
  read is still out; those never read come first, newest first, then the
  least lately read. A pass asks at most 20, with at most 100 reads out at
  once; each read counts only inside its 10 s deadline, and every outcome
  (a word, an error, an unknown status, a timeout) marks the row read, so
  the order moves on. A row whose read never comes back is not asked again
  until it does. One pass runs at a time; a call during a pass asks for one
  more pass after it, no more. Passes run right after a row is stored sent,
  when the watch lists a sent row again, then every 5 s while one is under
  two minutes old and every 30 s after. Work going off makes any answer
  still out write nothing. The wire item carries `lifeos`: `confirmed`
  (LifeOS's row reads sent, a calendar act's done), `drafts`, `gone`, and
  `queued` for anything short of LifeOS's word (no answer yet, past the
  day's asking, a table that cannot be read). A row decided before this
  host first asked carries none and reads as it always did. If LifeOS's own
  lane fails it, the watch turns the row `failed` (`failSent`) as before:
  it waits in his Outbox with LifeOS's reason, and the thread hears nothing
  of it.
- **What the thread is told.** For `mail.send` and `calendar.op` the tell
  at the press is `queuedNote` (words.ts), fixed words and no promise:
  "The owner queued held item N (…) in LifeOS: it goes after his undo time
  unless he takes it back. It is his now; do not send, draft or schedule it
  again." (a calendar act: "it is made once the calendar takes it"; a
  grant's: "A standing grant of the owner's queued …"). The linked task
  completes at the same moment as before, with "Queued to send: …" in
  place of "Sent: …".
- **A press from Mail's composer** on a held draft has already waited out
  the undo time in the window (work-mail.md "Undo for a held draft"): that
  one call carries `waited`, and only then does the hold ask LifeOS to send
  at once (`immediate`, which LifeOS takes only with `cause: 'press'`). A
  press here on the Outbox page, a grant's send and the phone's keep
  LifeOS's own queue and its Undo.
- `calendar.op` goes through LifeOS's `calendarOps` the same way
  ([work-agenda.md](work-agenda.md)); a LifeOS deployment without them
  answers `not built … (milestone 24)`.
The act's own result, which a thread's Results list keeps, says the same: "Queued to send to Dana Lee: Budget" for a mail and "Queued in LifeOS: Add Walk the ballroom" for a calendar change (`mailSendKind.execute`, `calendarOpKind.execute`), never "Sent to" or "Added" at the press.

## A thread asks for his press

**The invariant.** A held item leaves only on a fresh press of his, unless a
grant he made or a schedule he set covers that exact act; a thread's
request supplies neither. (An act that stays with him in a thread he asked
is never a waiting item: "Only what leaves him".) "His press" is his window on this host (the local
socket once it said the window's secret) or a client key that holds `approve` (`mustBePerson`). A thread's shell
can open the local socket too, but a socket that proved nothing is refused every decision at the door and is
`Caller.bare` to `mustBePerson` (remote-access.md "The local socket: only his window presses"). Its shell can still
read the app's files, which is the strict shell's to close. Every other path is closed: no tool names `decide` or `decline`, Away
answers questions and permission cards and a request is neither, a far
parent's `thread.answer` answers cards and questions only, and the box
browser refuses TempCode's own pages. Computer use on a Mac or PC does not
(below, "What this cannot catch").

**The tools** (the outbox module's own `tools`, in every Work thread, on the
one mount: Claude in-process, Codex and Muse through `app.workTools`; a mail
chat is refused both): `outbox_list({scope?})` lists the waiting items the
thread may name, each with a ref (`#N` for a host row, `mail:<id>` or
`calendar:<id>` for a LifeOS draft): its own tree's by default, the same
job's other threads' with `scope: 'workspace'` (a Work Chat sees its own
tree alone), never another job's; another thread's private change reads "a
change to a file others can open". `outbox_list` also gives each of the thread's own items that did not go
its `why`, the words his Outbox shows ("Not sent. …", "It may or may not
have gone; …", "Out of date. …"), so a thread reports facts and never
guesses; another thread's item keeps its reason to him (`seenBy`'s rule).
Where another computer keeps the job, it asks that home too, 10 seconds at
most (lifeos/far.ts `waitingAtHome`): what waits there for the thread is listed
with the home's name in its ref (`mail:<id> on <computer>`), and a home that
does not say, or whose LifeOS has not answered it, is told in one line, never
as nothing waiting. Such a ref is refused by `outbox_request`: he presses it
there.
`outbox_request({items: [{ref, do, at?}]})` asks; it answers
"Asked: request R lists N items (…). It waits for the owner's press on the
card in this thread; nothing has been sent." with `structuredContent:
{outboxRequest: {id, host, ask}}` alone (`ask`: the request's row count at
this call, 0 when it added nothing), and the card loads the request from
its host.

**The card is the check; his words are not** (requests.test.ts holds "yes, do them all", "go ahead" and "ok" to
one card of every item, each row bound to what it shows; his orders of 2026-12-02 and
12-03: "Don't make the thread be so strict about me having to give an exact
direct command for it to bring up a card, thats the point of an approval
card."). A Work thread brings up a card for any waiting item in its reach,
its own tree's and, with `outbox_list`'s workspace scope, the job's other
threads', at any time, with no words of his. A `quote` an older thread
still sends is dropped by the tool's schema, never judged. Every held
answer's tail, the tool's description and the Work preamble tell it to:
whenever something waits on him and he is in the conversation, bring up
the card; never ask him to phrase a command, list numbers or go to the
Outbox. The only refusals are facts: an unknown ref (another job's reads
the same), an item listed twice, one not waiting, one out of date asked
for anything but a discard, an old guest-link request, an add-on call of its
own that needs no press any more (`ASK_RUNS`), a kind that cannot
be sent later, and a later send with no time ahead (`ASK_NO_TIME`). A later
send goes at the time the thread proposes (`at`); the card shows it on the
row, and he presses it as asked or sends it now (`now` on decide).
**After his Not now** the thread's next ask waits for any message of his in
that thread, or two minutes (`ASK_CLOSED_MS`); within that window an ask
answers "the owner just closed the card" in one line and draws nothing.
**One open card a thread**: a new ask joins it (its rows added at the end,
its time to run out the later of the two), never a second card; the
transcript draws the card at the newest call that grew it, and an older
call's place reads "Joined the card below" (`ask`). What the asking thread
reads of another thread's item is unchanged: its tool result names the
request in counts and kinds (`genericHead`), and `outbox_list` gives a
private change as "a change to a file others can open"; the card shown to
him carries the full facts. Nothing in the hold changed: only his press on
the card releases anything, unless he turned on "Approve everything
automatically" for the job.

**The request** (`work_outbox_requests`, requests.ts): its thread and tree
root, job and sector, the items with the revision each had when asked, the
receipts issued and the ones
pressed, a generation, its state (`open`, `answered`, `declined`, `void`),
and an end a day after the last ask that grew it (the `quote`,
`source_seq` and `clause_digest` columns stay, empty, for requests from
before). Methods, each behind the person gate
with `approve`: `work.outbox.requests`, `request.get` (each row's item now
and, for a row unchanged since the ask and still waiting, a receipt),
`request.view` (he opened a changed row: a fresh receipt at what he sees,
which he then ticks himself), `decide({request, receipts, discard?, now?})` and `decline`.
The push `work.outbox.request` goes to approve keys alone.

**Where it stands** is checked when the request is stored (after any
fresh read), before the claim, and again inside each item's own lock just
before that item's claim (`decide`'s `admit`, on the row here and on
LifeOS's fresh copy alike): the thread still here,
unarchived and in the request's job, and each item's own thread too. What
became of each item is kept as it settles, so a press cut off keeps what
it reached, and an item it never reached reads "not started". At start the
host tells each open request again in the notice's words of now (from the
stored rows, judging nothing decided before LifeOS's list arrives), and
takes every closed request's notice out of the ledger, so no row from
before keeps a quote.

**Known gaps**, each listed by the hold's review and left by choice: LifeOS's
`compose:discard` takes an id alone, so its delete is not bound to
LifeOS's revision; a press cut off before its first result reads every
chosen row as not started; a Work Chat's reach is capped before its tree
is chosen; a host that stops between a thread's deletion and its cancel and
stays down past the mail's time cannot stop LifeOS's own timer (the drain
takes it back if the host is up first; it runs from boot, Work on or off,
and asks LifeOS again once Work is on: with Work off the host holds no
LifeOS session, so a removed thread's mail he scheduled can go at his time
while Work stays off, the schedule he set being what lets it go); Mail's own scheduled controls
(work-kit's) name no revision, so Send now, Move and Cancel from an older
Mail window act on the schedule as it stands; and computer use on a Mac or
PC reaches Docket's own pages in a browser (accepted by the owner on
2026-12-08, below). That needs his `/ui` signed in, in a browser on a
machine a Work thread drives: never sign `/ui` in there and it is closed.

Each round of the hold's review also closed: a later send refused on a
LifeOS draft whose thread is gone; every unmarked LifeOS schedule checked
by the drain, with no cap; a request never voided
before LifeOS's list arrived; and the digest never reading a request's
detail out of its ledger. Forms' Publish names the form revision its canvas
drew (`work.forms.publish {rev}`), refused when a thread changed it since.
The ninth round closed three ways round the gate: a thread's `html_render`
page or file under `/asset/*` carries `Content-Security-Policy: sandbox`, so
loaded top-level in a browser with his `/ui` cookie its socket's Origin is
null and refused (remote/ui.ts; a PDF keeps its viewer); a Work thread may
not launch or touch a screen of another machine or a phone (iPhone
Mirroring, Simulator, Screen Sharing, a remote desktop: `MIRROR_BUNDLES`,
`MIRROR_EXES` and other makers' viewers by a word of their name,
`MIRROR_WORDS`, in computer/policy.ts; Chrome Remote Desktop's page,
`mirrorPage`), where a TempCode client could take its clicks; and Accept of a thread's change to a published form, ours
(`work.forms.review`) or Microsoft's (`work.msforms.review`), and Messages'
send presses take `mustBePerson`'s rule.

**His press.** All of the rows, the ticked ones, or one by itself; a row
he discards on the card names its receipt in `discard` in place of the
thread's action. One check of the press (open, not run out, the
generation, every receipt this request's, none twice, none pressed before,
each the action and time asked, none of a row that goes only from its own
page), then one `UPDATE` adds these receipts to the ones pressed before,
on the condition that those are what it read: a second press of the same
rows, device or tab gets the request as it stands and runs nothing. The
rows then run through `decide` in the order the thread listed them, as an
Outbox press would: each its own claim at the receipt's revision (a change
after the card drew it fails that row alone), its kind's checks, LifeOS's
undo time, never `again`. Each row's end is kept and pushed as it lands.
The rows he left wait and the request stays open for them; once every row
is pressed or decided elsewhere it is `answered`. Nothing unlisted can be
named, and he may untick, never widen. A request's press is many: it earns
no offered grant. `via` reads `request:<id>`. Every kind goes from the
card (his Purdue card of 2026-12-03 held seven computer acts with no press):
a live screen's act, a computer act and a LifeOS reply that quotes its mail
have their receipts like any row, and the press (`decide` with `card`) takes
one row at a time in the thread's order, each through its own claim, its
screen and revision, and the fresh read its own page's press makes (a
LifeOS reply read whole); a row whose screen moved or went goes out of date
alone and the rest go on. An out-of-date row reads "Out of date", is never
part of a send, and opens to Discard and Ask the thread again. A live act a
restart made stale before 2026-12-06 still reads "The box restarted, so this
step was lost. Ask the thread again."; since then a live act keeps waiting
through a restart, and its thread is told nothing at boot. An open card never says "by you" before
he pressed: the answer's words show only once a press was made.

**What the thread hears.** One note a press, in place of the per-item notes
for its own tree's items (a kind that wakes its thread still does): "The
owner approved request R: sent 2, queued 1 in LifeOS (they go after his
undo time), 1 not sent (…), 1 still waits on the card for his press. Do not
send any of them another way." and a line an item by its ref ("#24: sent",
"#32: It may or may not have gone; he checks before it is sent again.
Windows did not let …"), its own tree's with his Outbox's reason, another
thread's in fixed words. While rows still wait the note comes ahead of its
next turn; the press that settles the last row wakes it once with every
item's end (`finishIfSettled`, `ctx.threads.resume`), so it carries on by
itself.
Not now: "The owner chose Not now on request R. The items still wait in his
Outbox. Ask again once he writes in this thread, or in two minutes." Void (its day ran out, every item
was decided elsewhere): "Request R ran out; the items still wait in his
Outbox." A removed thread's requests end with it, unsaid.

**How he hears.** `ctx.tell` as `outbox.request` (group `held`), "Asked:
Post 3 messages", the window's own name for it (`summaryHead`,
shared/work/outboxHead.ts) in its generic form: counts and kinds, never a
tool's or an add-on's own words or his quote, since a digest read needs only
`read`. A later send is named as its own act ("… later", Schedule N), key `request:<id>`, opening the
thread where the card is; it interrupts (he asked for it and waits on it),
and is done when the request is answered, declined or void.

**Who cannot answer it**, each held by a test (requests.test.ts,
outbox.test.ts): a thread (no tool names `decide` or `decline`, and a
`model` caller is refused whatever it carries), a routine (it runs as a
thread), a guest or read key, a key made for an MCP client and another host
over the link (`mustBePerson`), a far parent (`thread.answer` answers cards
and questions only; a request is neither), Away by any kind and its flips
(a request never enters the card stream), and the box browser (it refuses
TempCode's own origins at network dispatch).

**What this cannot catch.** A thread's shell runs as the same user as the
server and can reach the local socket, as it can for every held act; a
press there is a press. A thread may list more than he meant: it is still
only a card he reads and ticks, each row bound to what it shows. Computer use
on a Mac or PC can reach Docket's own pages in a browser, a Work thread's
included: a thread set on it could open `/ui` where he is signed in and
press his own held act there. The owner accepted that on 2026-12-08 ("I
honestly don't even care about having the rule"), after the check that
stood here from 2026-11-24 refused 17 to 23 real calls (background tabs,
every Electron app, pages not yet drawn) and sent threads to scripts of
their own (docs/computer-protocol.md §25.12). The box browser's fence still
stands, and an address it does not know as this host's (a new tunnel name
before the host learns it) is outside it.

## Approve everything automatically

His order of 2026-12-03, in his words: "there should be a toggle I can turn
on that updates live properly where all outbox is approved auto no matter
what." Per Work workspace (his job), off by default, kept on the job's host
(`work_outbox_auto`: the job, since when, by whom; outbox/store.ts `autoOn`,
`setAuto`, `autoList`; a removed workspace's row goes with it).

- **Turning on names what he was shown**: `setAuto({on: true, shown})`,
  the waiting items the question said will go, each by its ref and the
  revision it showed, read from the job's own list on its host at the press
  (`Outbox.autoWaiting`, the list the switch releases from). None named is
  refused (`AUTO_UNSEEN`), and so is anything else than waits by then: one
  more, one fewer, another in one's place, one that changed (`AUTO_MOVED`:
  "What waits in this job changed since this was asked. Look again, then
  turn it on."). What goes on that press is exactly the list he was shown.
- **Who turns it on**: his press alone. `work.outbox.setAuto({workspaceId,
  on})` is behind `mustBePerson(by, 'approve')`: his window or a client key
  with approve. A thread's own call, a routine (it runs as a thread),
  another host over the link and a read or operate key are refused; no
  tool names it; Away answers questions and cards and never this; a grant
  is never it. The job must be a Work workspace of that host (`isWorkScope`).
  `work.outbox.auto` (read) lists the jobs it is on for.
- **What it does**: every act held in that job goes as it is held, a live
  screen's act too, through the same claim and run his press makes
  (`hold` and `offer`, outbox.ts, beside the grant's release): decided by
  `auto`, via `auto`, each kind's own fresh checks, so an item out of date
  stays out of date and a failure waits on him as before. LifeOS's mail and
  calendar acts go as his send through LifeOS. What a pillar refuses (a
  withhold, the fence, the save rules) is not held and is untouched.
  Earned offers count none of it.
- **Turning it on releases what waits** in the job (held and live, oldest
  first, one at a time through `decide` with `card`); each item asks the
  switch again in its own lock, so a turn off in between leaves the rest to
  him. Turning it off is at once: the next hold waits on his press.
- **What the thread hears**: the held answer says "Approved automatically by
  the owner's setting: item N (…) is being carried out now. You will hear
  how it ended; report that, and do not call outbox_request for it."
  (`heldReceipt`, `heldLine`, `autoLine` for an add-on call answered
  inline), and then how it ended as for any press. `outbox_request` while
  it is on refuses an item the switch lets go (`ASK_AUTO`, by
  `Outbox.autoReleases`); anything else that waits on him (a `neverAuto`
  kind, a `pressOnly` item, a press that failed) still comes on a card. An
  open card in the job keeps such items and ends as "Approving
  automatically" when it holds none (`requests.autoOn`), and its thread is
  told once.
- **Items only his press lets go** (`pressOnly`, a column of
  `work_held_acts`, on the wire as `OutboxItem.pressOnly`): the held rest of
  a change with no card that went in part (`waits` on `ctx.held.create`),
  and a change with no card its disk refused in place (`noCard`, failed with
  `PRESS_AFTER_ALL`). No grant, no asked thread and no switch lets one go,
  the switch turned on later included: one rule says what the switch
  releases (`goesWithAuto`, src/shared/work/leaves.ts), read by the
  host's release (`autoWaiting`, and `setAuto`'s own check as each goes),
  by the question's count (AutoOffer.tsx) and by `outbox_request`. A
  database from before the mark has both kinds marked as it opens
  (store.ts `markOldPressOnly`: the refused rows by their error, a rest by
  the thread's change with no card into the same folder just before it).
  The column and that marking are one step, recorded as done in
  `work_outbox_done`: a database an older build cut between them (the
  column there, the rows not marked) is marked at its next open.
  `outbox/pressOnly.test.ts`.
- **Kinds no switch releases**: an act kind may say `neverAuto`
  (`ActKindDef`, src/shared/work/acts.ts): only his own press on that item
  releases it. It has no matcher, so no grant fits it, and this switch
  passes it by on each of its three paths: a new host row (`hold`), a
  LifeOS row the watcher sees for the first time (`offer`), and the rows
  already waiting when the switch comes on (`setAuto`, whose count leaves
  them out). With the switch on, a thread may still bring such an item to
  him on a card (`outbox_request` refuses with `ASK_AUTO` only an ask that
  names none), and an open card keeps its `neverAuto` items when the
  switch comes on, cut down to them. It is for an act whose press opens a
  standing door: `meet.publish`, a page that books by itself once
  published ([work-meet.md](work-meet.md)). `msform.publish` has no matcher
  either, yet this switch releases it today; that is left as it is.
  `outbox/neverAuto.test.ts` holds a new row, an offered row, a waiting
  row and the card.
- **Live everywhere**: one push, `work.outbox.auto {workspaceId, on}`, to
  every key that may read; the window keeps it in the Outbox store
  (`useAutoJobs`, `useAutoApprove`, read with the page's whole read, by
  the Settings row and by a thread's composer, `readAuto`).
- **Where he sees and sets it**: its home is the job's Settings, Approvals,
  "Approve everything automatically" (`job.auto`, outbox/AutoRow.tsx),
  shown only to a key that may approve. Turning it on asks once:
  "Everything a thread holds in <job> will go without asking you: mail,
  posts, file changes and deletions. N items waiting now will go." with the
  delete line (`deletesLine`) when what waits deletes anything, and the
  verb "Turn on" in red; turning it off is at once. While it is on the
  Outbox says so under its header, one quiet line a job, "Approving
  everything in <job> automatically", with Turn off. Done says "approved
  automatically" for what it let go. A thread of the job says it in its
  composer's row, "Approving automatically" at the left, a press that
  opens the job's Settings at the row (WorkComposerRow.tsx `useJobAuto`,
  read once per host), and the Access list's last line reads "This job
  approves everything automatically" in place of the hold. The phone does
  not show it yet.
- **Offered where the cards appear** (outbox/AutoOffer.tsx `useAutoOffer`),
  since it shipped on 2026-12-03 and he never found it in Settings: while it
  is off, a thread's request card carries "Approve everything
  automatically…" at its foot's start (and in the bar of its Outbox page,
  where the pane is wide enough), and a held item's Send menu ends with the
  same words under a separator. Each opens the same question Settings asks
  (`AutoConfirm`; it leaves out the kinds only his own press releases,
  `NEVER_AUTO_KINDS`, as the host does) and
  turns nothing on by itself; the question counts what waits from the job's
  own list on its host, read at that press, and is not asked when the host
  does not answer. Not offered while it is on, in a Work Chat, to
  a window that cannot name the job, or before the host said whether it is
  on.

## What deletes

Every item carries `deletes` when its act deletes something of his (`deletesOf`, src/shared/work/deletes.ts, set by
the host in `withChanged` on every item it hands out: lists, `get`, pushes and a request's rows), read from the
payload's facts and never from its words: `{count, forGood, how, noun, off?, across?}`.

| Act | Deletes? | For good? |
|---|---|---|
| `file.act` trash | each thing, to its place's bin | where the place has no bin (`noBin`) |
| `file.act` move off a drive with no bin (`noBin`) | the originals, once each copy is checked | yes |
| `file.act` move to another computer (a file ref's host other than the destination's) | the originals there, once each copy is checked | where there is no bin |
| `calendar.op` cancel | the event, for everyone invited | yes |
| a rename, a copy, a make, a move within one computer, `msform.move`, a guest link's revoke, a discard of a held draft, edits | no | |
| `addon.call`, `computer.act` | not known from their facts: not marked | |

Every press that would take a deleting row says so before the rows and in its press: the destructive callout
(`DeletesLine`, outbox/parts.tsx: `Alert` in its error tone, held at the top while the rows scroll) with the words of
`deletesLine` ("Deletes 7 files. 2 cannot be put back.", "Moves 3 folders off R:. The originals are deleted for good
once each copy is checked.", "Cancels 1 event for everyone invited."), each deleting row's own mark and word at its end
("Deletes", "Deletes for good", in the thread's order), and the press's label ("Approve 12, deleting 7",
`withDeleting`). On a request's card and the Outbox's ticked summary they count the ticked rows only, so unticking one
changes the line and the label at once; an item's detail leads with the line while it waits. A row asked as a discard
deletes nothing of his and is not marked. A row that deletes three or more things says their count and place in its
act ("Delete 14 items from Esports Staff, General") and names each thing under it (`deletedNames`, outbox/parts.tsx;
`DeletedNames` in SummaryList.tsx): all of them up to twelve, else the first ten, then "Show all 14" in place; a folder
among files says "folder". The head counts things and names them as this line does (`fileNoun`, outboxHead.ts), and the
press's "deleting N" is everything it takes away, in things (`deletingCount`).
One or two things are named by the row's own sentence. The press asks nothing more: the card is the confirmation. Once pressed, the
sum says what it did ("Sent 1, deleted 7, moved 3": `resultsHead` counts a done row by `how`). The phone reads
`deletes` through the contract but does not draw it yet.

## The press, grants, and who may decide

| Method | Needs | |
|---|---|---|
| `work.outbox.list`, `get`, `grants`, `rules` | read | `get` adds a computer act's picture |
| `work.outbox.send`, `discard` (with `rev`), `edit`, `askAgain`, `decide`, `cancelSend`, `sendNow`, `undoSend` | approve | `discard` takes his `reason`; `askAgain` puts an out-of-date item away and wakes its thread to draft it again |
| `work.outbox.grant`, `ungrant`, `setRules`, `setForWork` | admin | |

A window whose key may not make grants on that host (`linkMay`, docs/agents/work.md
"The switch") is offered none: no Send menu's grant, no offer under a sent
item, no Remove in Grants. Approve and Send stay.

The socket's gate checks the capability; the module checks again with one
gate, `mustBePerson` (server/ownerAccess.ts, re-exported by
work/outbox/person.ts), in front of every Outbox
press and Mail's held-draft verbs (send, reschedule, cancel, send now): his
window on this host, or a client key (`audience: 'client'`, carried
through Work dispatch as `Caller.audience`) that holds the capability.
Refused whatever it carries: a thread's own call (`kind: 'model'`),
another host of his over the link (`peer`), and a key made for an MCP
client. No tool of any thread reaches these methods.

**One press, many items.** `work.outbox.decide({items: [{ref, do, rev,
reason?, again?}], via?, many?})` is the one decision service (`many`: a
desktop press across hosts, so each host's part is many even with one
item): each item runs
through the same `send` or `discard` a single press does, four at a time,
and answers its own result (`{ref, ok, item?, error?}`) in the order
asked. The host decides whether the press is many (more than one item):
many earns no offered grant and breaks a run. An item out of date is
Discard or Ask again only ("This went out of date: discard it, or ask the
thread again."); a live screen's act, a computer act and a LifeOS reply
that quotes the mail it answers go only from their own page, alone, or from
a thread's card ("Open to send" elsewhere). One item named twice in a press is refused the second time. A
desktop press across hosts sends one `decide` to each host. A LifeOS
reply's quote is read fresh at the press (the list's copy lacks it), and a
LifeOS discard claims the row here before LifeOS deletes its draft.

**A LifeOS mail read whole.** Its detail reads the item again
(`work.outbox.get`, with the quote) before Send may go. A read the host's
LifeOS session failed says that cause by the down rule with the item's host
named, in the detail's notes (`useMailUnread`, outbox/MailUnread.tsx): the
red note with Retry (the read again) for silence, else a muted note with Sign
in, Show the code or Open Settings where this window may, else who can; "The
mail did not load" with Retry for any other cause, the cause the host's live status's over the read's
(`useLiveDown`), so a sign-in begun elsewhere is Show the code at once. LifeOS still connecting keeps the quote's bone beside a muted note with no press,
"LifeOS is still connecting on the box". A fresh status of
that host that says connected reads it again with no press.

**Send later.** Send's menu offers a time on an item whose kind may wait
(`OutboxItem.later`; the kinds in `LATER`, outbox.ts: a LifeOS mail,
`office.mail.send`, `teams.post`, `chat.reply`; only a kind that checks
itself again when it runs is there). `decide` with `do: 'later'` (a minute
to a year ahead) moves the row to `scheduled` (`schedule_at`,
`schedule_zone`, `schedule_by`, a `schedule_gen` each change moves on) at
the revision he saw; it lists in Waiting's Scheduled section and is not
counted. A scheduled send earns no offered grant.
- **The host's timer** (one `setTimeout` for the next time due, while Work
  is on) runs each due row on its own claim, `claimScheduled(id, gen)`, so a
  Cancel send or another time in between wins. At its time it checks again:
  the kind's deadline (`by`), the thread's workspace still there, then the
  kind's own fresh checks in `execute`. `via` reads `scheduled`.
- **Never late.** A time more than 15 minutes past when the host comes up
  (`recover`) or when the timer wakes goes back to held with "Missed its
  time while the host was off" (`MISSED`).
- **A LifeOS mail** has one timer, LifeOS's: the host stores the time on
  the row first, then calls `compose:send` with `sendAt`, `sendZone` and
  `cancelIfReply` as his press; a refusal puts the row back to held with
  why. The watcher reads what LifeOS's timer did (`settleScheduled`,
  lifeosHeld.ts): listed with its time, it waits; listed as a draft or a
  failed send, it is held again; gone from the list and queued, sending or
  sent in LifeOS, it went, and the thread hears and the linked task
  completes once.
- **Cancel send** (`work.outbox.cancelSend`) returns it to held; a LifeOS
  mail only after LifeOS's `compose:cancel` says it took it back
  ("It is already on its way" otherwise). **Send now**
  (`work.outbox.sendNow`) runs it at once on its own claim (a LifeOS mail:
  `compose:sendNow`). Both take the `rev` his screen drew, so a press from
  an older view never takes a time set again since. Mail's own cancel,
  move and Send now of a thread's draft go through the same row, under the
  item's own lock. Removing a thread or workspace settles its schedules: a
  host timer's at once; every LifeOS mail of theirs is marked
  `cancel_wanted` in one statement before LifeOS is asked anything
  (`markCancelFor`), each is taken back from LifeOS under its own lock and
  only then put away, and one LifeOS cannot reach stays scheduled and
  marked: the drain asks again every minute while Work is on
  (`drainCancels`), whatever LifeOS's watch says, least lately asked
  first. The drain also marks any scheduled LifeOS mail whose thread or
  workspace is gone but was never marked (a stop between the removal and
  its hook).
- **What LifeOS's timer did** is read under the item's own lock, fresh,
  and every write names the generation read then: a Send later, a move or a
  Cancel send under way finishes first, a listing read before his Send
  later never puts the row back, an answer lost on the way leaves the row
  scheduled when LifeOS took the time, and the thread hears "went at the
  time the owner set" once LifeOS says `sent`.
- **Work off** ends the rest of a due batch: each wake belongs to one Work
  period, and an item is claimed only while that period lasts.
- **Undo** (`work.outbox.undoSend`, the press's toast): a LifeOS mail
  LifeOS still holds in its undo time goes back to a draft through
  `compose:cancel`, the row is held again, and the thread hears "The owner
  took back held item N … before it went." Once it went, Undo answers
  `{back: false}`. A kind with a way back keeps Results' undo; every other
  press has none.

**What he saw is what goes.** Every name is made canonical first: a host
ref to a row that records a LifeOS item is that item's LifeOS ref, so no
alias skips LifeOS's revision check. Presses on one item run one after
another (`serial`, one lock per run key), each from what the last left,
before any outside call; a press that waited finds the item as the first
left it and runs nothing. The revision he saw (`rev`, the item's
`updatedAt` as his screen read it) is part of the claim's own `UPDATE`
for a send and a discard, so a row that moved since is never taken on
that press (`CHANGED_SINCE`). The push (`work.outbox`: how many
wait, how many tools are unreviewed, the item that changed) goes only to
keys with approve.

A sent act completes the thread's linked LifeOS task
(`ctx.links.completeFor`, the thread at the top of the tree), once, and
keeps owing it while LifeOS is out of reach; a mail or calendar act's reason
reads "Queued to send: …", since LifeOS still holds it. A call held only because its
add-on was never reviewed completes nothing. The thread hears how its act
ended as the app's own note: an add-on call and a computer act wake it with
what came back; the rest are told quietly ahead of its next turn. A
discard says his reason when he gave one (never for a change to a file
others can open) and "from another device" for a press from a paired
device. Ask the thread again wakes the thread: "The owner asks you to redo
held item N (…): it went out of date because <why>. Draft it again from
what is true now."

**An archived thread's items.** They wait in his Outbox as before, and his
press carries them out, all but a computer step, which is out of date in an
archived thread before and after a restart: it stays with him, and Ask again
brings the thread back to look anew (ctx.ts, `ActStale.waits`). A press that asks the
thread for something (Send on an add-on call, Ask again)
first brings the thread back, as his message into it does (`revive`), and the
result then starts its turn. Everything else leaves it archived: Discard, a
kind told quietly, an item that goes out of date, a send he timed, a grant,
"Approve everything automatically". A line that would start a turn there is
parked on disk for the thread's next one (sessions.ts `shelved`). Restore
alone starts none: where such a line waits, the thread says so in one row
(`sayKept`). Archived again while the act runs, it stays archived. A
thread that does not wake (its folder is gone) never undoes or repeats the
act: the item reads "Its thread did not start" (`threadError`), said where he
pressed and in Done. Its open request ends as before.

The archive the app does by itself (cold.ts `sweepArchive`) leaves a thread
while an item of its waits, failed, is timed or on its way, or a request of
its is open (`outboxWaits`, awaited.ts); one sent, discarded or out of date
holds nothing. While LifeOS has yet to say what it holds, a job's threads are
left for that pass.

**A grant** is made only from a held item (`work.outbox.grant({from,
matcher})`), and its matcher must fit that item. It fits later acts of the
same workspace and kind, made after it. A grant made from a routine's act
carries that routine and fits its runs alone; a routine's act fits no other
grant. A thread acts for the nearest routine run above it, by parent or
starter, so a run's subagent is the run (`routineRunOf`). A thread whose
line this host cannot verify within 32 links acts for an unknown run
(`ROUTINE_UNKNOWN`) and takes no grant. For a far starter, the receiver
needs the verified `noRoutine` flag above. For an add-on call the host seals the server's digest and the tool's
(its description and input as listed, `toolDigest`) into the call and the
matcher: a server that redefines the tool gets neither the grant nor the
press, and a matcher that names arguments fixes the rest: a call that
carries an argument the grant neither names nor leaves `free` (a `bcc`, a
second channel) does not fit it. A matcher with no arguments fits any call
of the tool. For mail, every recipient (copied and blind-copied too) must be a
person or an exact domain the grant names. A computer act takes a grant
only as offered below ("A computer act"); its matcher names the thread, so
it ends with the thread's errand. Away makes none, and no agent can.

**No grant sends a Microsoft form's link.** `notGrantable` (outbox.ts) also
answers true for any act whose payload's words hold a form's link people
answer at (`hasFormLink(payloadText(payload))`, src/shared/work/msforms.ts: a
Forms host's `ResponsePage.aspx?…id=` or a `forms.office.com/r/` short link,
in a mail's text or html, a chat reply, an add-on call's arguments, any
kind). So no standing grant on `mail.send`, `chat.reply` or any later kind
sends it, a grant asked for from one is refused
(`NO_GRANT_FROM_FORM_LINK`), and such a send earns no offer and breaks the
run it falls in: the link reaches people only on his press. The text is read as a
client would: HTML character references (named, decimal, hex) and percent-escapes
decoded, every address parsed and its host compared by `isFormsHost`; a payload
`payloadText` could not read whole (past 400 strings or 8 levels) counts as
holding one (`PAYLOAD_UNREAD`).

### Offered grants

He need not think of a grant: one he has earned is offered
(`work/outbox/earned.ts`). When his own press (`owner` or `owner:remote`,
never a grant's) has sent five held acts in a row (`EARN_AT`; three for a
computer act, `EARN_AT_COMPUTER`) that one narrow matcher fits, each as the
thread wrote it and all within 30 days (`EARN_DAYS`), the host keeps one
offer for that matcher, beside the item whose press completed the run, and
on the thread's card he pressed (below, "Where he meets it"). The matcher is the one each act earns on its
own (`earnedOf`), so it is never wider than any of them:

| Kind | Earns | Earns nothing |
|---|---|---|
| `mail.send` | its account and its one recipient (named by address; the account, not one of its addresses, is what a mail grant binds) | two or more people (to, cc and bcc together); a domain is never offered |
| `calendar.op` | an answer (accept, decline, maybe) on one account and calendar; an invite of one person there | a change, a cancel, a proposal, a series, an uninvite, no account |
| `addon.call` | its server and tool (digests sealed as for any grant) with every argument fixed and none free | a call held without the digests, or held only because the add-on was never reviewed |
| `computer.act` | its thread, computer (`via`), app, window title, verb, and the control the host read (`button "Remove"`) or, held on the model's own flag alone, that flag (`delete` or `send`) | money (a control named Pay, Buy, Purchase, Order, Checkout, Subscribe, Unsubscribe, Transfer, Donate or Book, or the flag `pay` or `subscribe`), any other flag, a step after the one the host read that is more than a wait or a look, a read the host marked no grant's (a command line), a page's own outward control, opening items (`computer_apps`), a row with no window or held before rows carried their thread |

Every other kind (a Teams post, a form, a guest link held from before,
Office mail, a Google share, a file act) earns nothing. Why five in thirty days: one
press shows nothing; five unedited presses on the same narrow target is a
habit he has already decided on five times, and a month keeps an old habit
from counting.

- **As the thread wrote it.** The host keeps an act's words at first sight
  (`work_held_first`: a host row at `hold`, a LifeOS draft when the watcher
  first lists it), and a send counts only when what goes is those words:
  for mail the people, From, what it answers, its Gmail thread, subject,
  text, html (exactly), files; for a calendar act its event, route and
  fields (spacing aside in text); an add-on call's arguments exactly. A
  LifeOS draft with no edit time, edited more than 2 s after it was made by
  the time the host first saw it, or made more than 30 days before, never
  counts; nor does a draft an agent edited after the host first saw it
  (its words are no longer the ones first seen).
- **His press, alone.** A send of several by one press (a group's Send N,
  ticked rows: `send({many: true})`) is one gesture and counts for none.
- **What breaks a run.** Any decision aimed at the same target, by its words
  as sent or as first written (`targetOf`: an edit that moved a mail from
  Dana to Sam breaks both), that is not a clean press: an edited send, a
  discard, a send still going or failed (until a later press sends it), one
  of several. A grant's send is
  passed over. The history is the rows' own: their workspace and routine as
  held, so deleting or moving a thread changes nothing. A routine's acts
  count only toward that routine's offer, a run the host cannot place
  (`ROUTINE_UNKNOWN`) toward none, and a Work Chat's acts toward none.
- **What a run passes over.** A grant's send, and an act that went out of
  date (a restart, a window that moved): neither is a decision of his.
  A row only his press releases (`pressOnly`) never counts.
- **Once.** An offer is kept per workspace, kind and matcher
  (`work_grant_offers`), whatever became of it: dismissed, taken, or closed
  by a grant he made by hand that fits its item. None is made while a
  standing grant already fits.
- **Only his press makes it.** `work.outbox.offers` (approve),
  `takeOffer` and `dismissOffer` (admin) refuse a thread's own call as the
  other methods do, and no tool names them. The screen never gets the
  matcher: `takeOffer({id})` runs the same `grant` from the offer's item
  with the matcher the host worked out, and every check of a grant made by
  hand applies. The thread is not told it earned anything, and Away presses
  nothing. An offer keeps its run, each send with the time of the press that
  sent it, and stands only while every one still reads sent from that press
  (one LifeOS failed later drops it, and a later retry does not bring it
  back; a fresh run makes a fresh offer in its place), its item is in the
  workspace it was held in and earned in, and no grant covers it. A grant
  like one that stands is that one (`grant` answers it), so taking an
  offer and asking by hand never make two; `takeOffer` makes the grant,
  then marks the offer.

#### A computer act

The case it was built for: in December a Discord thread on the Windows VM
held 21 role-member removals, and he pressed each on its own card ("Why do
you need a card for removals? Just do it."). Three presses of the same
Remove in the same window of the same thread now earn "stop holding it
there" (`computerGrant.ts`: `computerMatcherOf`, `computerGrantFits`). The
grant names the thread (`thread` on the row's payload, set at hold), so it
fits that thread's errand and nothing after; another window, another server,
another control or another thread waits as before. A grant carries out a
live act the way his press and "Approve everything automatically" do: the
window is read again first, and a screen that moved is out of date
(`hold`, outbox.ts). The thread hears "A standing grant of the owner's
covers it" (`heldLine`). Widened from the rest of this section, and only so
far: a computer act may be granted at all, three presses earn it in place
of five, and a press of one row on a thread's card counts (before, every
card press was "one of several", so no card press ever counted).

#### Where he meets it

A month of use (CU 5, 2026-12-08) found 168 of 179 held acts pressed by
hand and no offer ever made: the kinds he pressed (93 file acts, 16
computer acts) earned nothing, every press on a thread's card counted as
one of several (`requests.ts` passed `many: true` for a press of one row),
and an offer showed only under a sent item on the Outbox page, which he
never opened to press. Now a press of one row on a card counts as his
press, and the card carries the offer (`OutboxRequest.offer`,
`Outbox.offerOn`): the card whose press earned it, and an open card whose
waiting row the grant would cover. On the card it is one muted line under
the rows, "You pressed the last 3 like this." with Stop holding alone
(`OfferLine` `card`); folded once every row went, the line sits under the
card's one line on its glyph column. Taken, it says "Stopped holding mail to Dana Lee" (`madeLine`, one sentence, no label and colon) with
Undo. A card he leaves is his no; the Outbox's line under the sent item
keeps Dismiss.

## Computer use

In a thread that carries a job (a Work thread, or a job's thread in one of
its repos: `fencedSession`) the host classes each call from the screen, whatever the
model flagged (`readOutward`, `shared/computer/outward.ts`; the list of
names is data there). Held: a click, press or pick on a control named for an
outward act, or inside one; a click by position that lands on one; a press
with no target where the pointer was left; a menu path naming one; Return or
a typed line break in a chat's message box, in a composer, in a field beside
a submit, or in a sheet whose default may send; Command or Control with
Return where that sends; Space or Return on such a control; and any call the
model flagged. It also holds edits in a live co-authoring editor as
`Edit`, with the text or keys and the app or page host. The host reads
the window afresh, with frames, when a step lands by position, goes to the
focus, acts on an element by its number
(the number may name another control by now: a Next become a Send), clicks
where the pointer was left, clicks, types, pastes, sets a value, selects
text or presses a key by a name (the Mac finds the name on the live window),
or names an element its book lacks. A key or typed text by name is judged on every element the
name finds (a line break typed "into" a focusable Send is held), and one
whose name finds none, or several, is refused (`HELD_UNPLACED`).
If that read fails the call is refused (`HELD_UNREAD`): nothing is judged
against an old book or an empty screen. A call is kept only when every
step's target can be placed on the read (a click or key by name finds one element;
a click with no target has a known pointer); else it is refused
(`HELD_UNPLACED`), so a press never runs a bare index, point or name on
whatever took its place. A click with no target while the pointer is
unknown (no call put it anywhere, or a menu pick since) is refused so
before it is judged, held or not: the cursor may still sit on a Send.

A click by name is judged against every element the name may find, so an
icon inside a Send is held as the Send is. A held call is a `live` row with
the window's picture. On his press the host reads the window again, finds
each target by what it is (role, name and the names above it), and runs the
call only if every field's text, whole, who it goes to (every heading, and
the text beside each Send: a chat's header, a To line drawn as text), what
is ticked, switched or chosen (checkboxes, radios, switches, tabs, a pop-up's
option, the rows chosen in a listbox) and every target are what he was shown, and a click by name or with no target still finds, by
its name or under the pointer, the element it found then; else the row reads `stale` and nothing is sent.
A field the window's read prints cut (past 160 characters) is read again
whole by itself (`state.get` with `element`) at the hold and at the press,
and bound by its digest; a field that cannot be read whole refuses the hold
(`HELD_PARTIAL`) and makes the press stale. A deleted thread and a closed workspace make it stale.

**Whose button it is.** Share, Order, Accept, Approve, Decline, Reject,
Delete, Remove, Invite and Unsubscribe say nothing of whose they are, so a
step on one keeps the words beside it too (`HeldTarget.near`, outward.ts):
its row with that row's names, values and ticks; with no row, or one that
says nothing, the nearest group that says something; with none, everything
the read holds. On his press a row is found again by its words, wherever it
stands now; a group must stand where it stood and say the same. The words
must fit one place at the hold and one at the press: two rows alike, a
window that says nothing, or words that cannot be read whole read `stale`.
The flags "Change who has access" and "Move or rename files" are bound the
same way; a drag by the row it takes, and by every row selected with it in
the window it starts in. `stale` too is a row with no such words (held
before they were kept, or by an older Docket on another computer):
`lacksNear`, asked before the computer is. A Send, a Pay and the like bind
the window as above; a Reply or a Forward binds no words beside it.

**What is selected.** A step of that kind with no row of its own (a menu
pick, a key, a button in a toolbar or a group) acts on what is selected, so
its mark keeps that too (`heldMark`, outward.ts): the words of every
selected row of a table, an outline or a list, and that none was, if so. On
his press the same rows must be selected, wherever they stand now; rows that
are not may come and go. `stale`: other rows, one more or one less, a row
that says nothing, was read cut or says what a row not selected says too,
and rows out of view that may be selected (`mayReachOn`): none is seen
selected in a list that has some, or the selection reaches the edge they lie
beyond. The Mac's reader says on which side they lie; Windows' does not, nor
does a read cut to its budget, so there either edge counts. Single rows
picked out of view, away from the edge, cannot be seen, so the item says
after what the step acts on (the On row, `unread`) "Rows out of view were
not read." A row held with nothing kept of the selection never runs
(`lacksSelected`).

**Where that rule gives way (`Ease`).** A button may act on no row at all, so
two cases are bound as seen, with the same line on the item. A press in a page
(never a menu's pick, a key or a drag) beside a list of that page with none in
view selected: bound as none. A reader that cannot say what is out of view
(Windows, a cut read) with one row alone selected at an edge, as a sidebar's
first item is: bound as it is; two or more that reach an edge are not. Both
hold for Invite, Order, Accept, Approve, Decline, Reject and Unsubscribe. A
share, "Move or rename files" and "Change who has access" stay strict where a
list shows that its rows can be picked: a tick box in it, or a selected row. A
delete and a remove stay strict but for a page's list of links or plain
groups, because no reader says of any other list that its rows cannot be
picked: on a page, in a Mac app and on Windows a read prints `selected` only
where it is true, and a tick box with its state. Rows ticked in a page are
bound by their words too (`tickedRows`), since the window's mark holds a box
only by where it stands; in a long list they count as selected ones for a
strict act, which goes once they are in view and away from the edge. The item
keeps the ease with its mark; a batch goes by its strictest control. Where the
reader cannot say, a tree (`outline`) keeps its own place: its one selected
row at an edge, File Explorer's "Home", does not hold up a strict act when
another list of the window has rows picked and those pass the strict rule; the
words of both are bound. With nothing else picked, or both at an edge, it is
refused. Left open: a run of rows whose only one in view is the one at the
edge, for a strict act only in such a tree, and rows picked out of view on a
page.

**What no press could ever run is not kept.** Where the press would be `stale`
on the very window he was shown (`unkept`), no row is written and nothing of
the call runs: the thread is told why and what to do (`unkeptWords`,
computer/result.ts). Rows out of view and none in view picked: bring the
picked ones into view, or pick them in a call of their own, and read again;
for an act on no row, he does it in the window. A selection that reaches the
edge: pick the rows it acts on and bring them and the ones around them into
view, or, for all of a long list, he does it in the window. Two rows or
controls alike, or nothing that says whose: he does it in the window. A drag
by position: name both ends by their numbers. The same holds for a page's step
(`heldStep`), where the steps before it ran and none after it did, and for an
act a linked Mac kept, one with an older Docket too (bridge.ts). A question a
press opened is left open for him, with the words on its item (`leftOpen`). A
row written before this still reads `stale` on his press.

**A click and the confirm it opens are one act.** When his press runs a held
step that the screen read as outward ("Remove"), and the steps open a dialog
that was not on the screen before asking the same act, the host presses that
dialog's one confirm as part of the act (`confirmOf`, shared/computer/outward.ts;
`confirmOpened`, run.ts): a control bearing the act's own verb ("Remove",
"Remove member"), or a plain Yes, OK or Confirm in a dialog whose words name
the verb. It runs as its own pressed call, bound to the window as just read,
so it goes as any press does or not at all, and the thread reads "Confirmed
in the dialog it opened: button "Remove"." Nothing more is pressed when the
dialog asks something else, offers two such controls, holds a field with
text, or was open before; the thread then meets the dialog as before. One bot
removal in the Discord rebuild took five cards, the click and its confirm
each needing one.

A question that names something his card did not is another act (`asksOther`):
the dialog stays open and unpressed, its button waits as an item of its own
with the question's words and a new picture, and the thread reads both. The
host looks for no names. Every word off a short plain list, every number and
every "all" or "others" must stand in the control he pressed, in the words
beside it, or in a heading or a title; and at least one beside the control.
So "Remove Dana from Moderators?" goes with a press on Dana's row under
Moderators, "Are you sure?" goes as before, and "Remove Sam?" or "Remove all
members?" waits. A question in another language waits too, and one the read
cut (a name past 100 characters, a text past 160) is left open for him to press
in the window. The act he pressed ran, so its item reads as done; under its
title it says "The question it opened is too long to be read whole. Press it
yourself in the window." (`left`, run.ts `leftOpen`), once more as a notice
where he pressed, and its thread hears the same. So does a question that
changed as it was pressed, or whose words could not be told apart.

**Many like acts, one card.** A held computer act's answer tells its thread
to make every like act the job still has (more removals, more invites) at
once, without waiting for this one to run, each held as its own item, then
to ask for them together with `outbox_request` (`LIKE_ACTS`, words.ts); the
Work preamble says the same for any held kind. He answers the card with one
press; each row runs in the thread's order against the window as it is at
that moment, and one whose window moved goes stale by itself and is put away
while the rest go on. His words of 2026-12-03: "Why can't you just queue all
the removals together?"

**After a restart.** A `live` row keeps waiting. Its press makes the call
again from the row's `tool`, `args`, `mark` and `targets`, through its
thread's queue, on the computer that held it: the payload's `via` (`vm`,
`box`, `mac` with the linked computer in `mac`, `page`; none for this host's own screen), found by `heldComputer`, which
each computer's wiring sets with `configureHeldComputer` (run.ts). The press
reads the window first, as every press does. A computer that cannot run now
(the VM asleep, computer use off, none on this host) fails the press as not
sent with its reason ("The Windows VM is asleep. Wake it and press again."),
and a plain press tries again. The thread's own bound window went with the
restart, so a call that named no window reads the one he was shown, by the
title the row kept (`window`: the title the window bore when it was read,
whatever the call named it by, a `#id` or a part of a title), and a row that
kept none reads stale (`NO_WINDOW`). The service takes a title loosely, so
the host asks first (`pressed.rebuilt`, run.ts): exactly one window of the
app bears exactly that title, or the step is out of date; the read and
every step of the call then go to that window by its id. A step in a
browser reads stale before any of that: no tab is known across a restart.
A click with no target of its own reads stale: where the
pointer was went with the restart. A row whose thread was archived reads
stale.

**What stays with him.** In a thread he asked for the job (he wrote in it,
or above it), a step that only puts his own things in order runs with no
hold, as a step the host never read as outward runs: a step the model
flagged `sign_in`, `site_permission` or `warning` (`computerActStays`,
`shared/work/leaves.ts`; `ComputerHold.asked`, which Work sets to
`ctx.threads.asked`). Every step the screen reads waits for his press: a
control that sends, posts, publishes, shares, pays, deletes or removes, a
page's own outward control, every step in a console and an edit in a
co-authoring editor (below), and so does every other flag, `files` among
them, but `upload` ("An upload", above), which holds nothing in any thread; a flag never frees a step the screen reads. A thread he did not ask, a routine's
run among them, holds all of it as before. Away answers such a step as it
answers a plain one. A box thread's call on the Mac carries the box's
answer as `hold.asked`; an older Mac drops it and holds as before.

**Edits other people can see live.** `coauthorRead` holds typing, paste,
setting a field's value, and keys or held keys that write, erase, format or
undo. These include printable keys, Return, Tab, Backspace, Delete, and
Command or Control with V, X, Z, Y, Enter, D, B, I or U, and a menu item
or button picked by path, name or element whose name starts Paste, Cut,
Undo, Redo, Delete, Clear or Replace (`picksEdit`). Looks, waits,
scrolls, pointer moves, clicks that place the caret or select, arrow keys,
Page Up and Page Down, Home and End, Copy, Find and Escape can run.
The host reads the browser's address afresh before an edit. The list
covers Google Docs, Sheets and Slides, SharePoint, OneDrive and the
Office web hosts (`COAUTHOR_HOSTS`), less the mail and chat pages that
share their domains (Outlook and Teams on the web: a draft there is no
shared file, and their sends are held above). Word, Excel and PowerPoint on Mac
and Windows all count, since the screen cannot tell which files other
people can open. Each edit waits for the owner's press, and no grant
covers it. For Office files, use the Office tools such as
`office_doc_edit`, which check sharing and hold shared changes.

**A page's own outward controls.** Some pages name an outward act with
words no verb carries. `PAGE_OUTWARD` (outward.ts) lists them by the page's
host and path, the control's role and name, and where it sits (inside a
menu or control by name, or with that one expanded on the screen; or in a
dialog by its words). Today it lists Microsoft Forms reached from pages that
stay open to agents: a SharePoint library's Create or upload → Forms
survey, the library's Forms → Create new form, Excel for the web's Insert →
Forms → New Form and Send Form, and Forms' results' Open results in Excel
with its dialog's Continue. A click on one (by element, position or name)
and Return or Space with the focus on it are held with the window's
picture, the read carrying its kind: `send` for Send Form, `access` for the
rest. Return or Space on one is read so before the co-author's edit rule,
since SharePoint and Excel are co-authoring pages. The verbs stay as they
were: Send Form on any other page is still a plain Send. Forms' own pages
are not driven at all: a Work thread's step there is refused
([computer-use.md](computer-use.md) "Microsoft Forms is not a page to drive").

**What this cannot catch**, in the same class as the shell: a click by
position on a control the screen reader gives no name (a canvas app, a
picture of a button, a remote screen past the listed ones; the listed
remote screens and mirrored phones a Work thread may not use); a control named off the list; an
act split so that no single call reads as outward; a web address whose page
acts on being fetched. The editor rule needs a listed app or a readable
address on a listed host. It judges the page before the call, so a batch
that switches pages before an edit can escape the check. It checks the
listed key chords and input steps. A wrong match costs one press. On a
SharePoint or Excel page: an outward control named off `PAGE_OUTWARD` or
drawn with no name; a redesign that renames a listed control (the canary is
how we learn); and the shell, as everywhere.

**A command line in Windows** (the Windows VM, and a Work thread on any
Windows host). A Windows desktop has more ways to a command line than a
browser page. The first line is the VM's own image: setup turns on
DisableCMD, NoRun and a DisallowRun list for tcuser, refuses programs and
scripts in the user's folders by Software Restriction Policies, and pins
Windows Terminal as the console (docs/agents/work-winvm.md). The host's
rules here are the second line, on top of the rest:

- **Launch by name, from a short list.** In the VM (`RunHost.vm`, set by
  the VM's computer service) `computer_apps` launches only the apps Work
  needs, by a bare name or their file (`VM_LAUNCH_APPS`, policy.ts: Edge,
  Notepad, File Explorer, the Office apps, Teams, Calculator, Paint,
  Photos, the Snipping Tool, Acrobat); never a path, a link, a quote, an
  8.3 name or a trailing dot, since Windows opens whatever it is handed. A
  list of what may not be launched cannot be complete (MSBuild with a
  project file, ftp's `!`, a help file); the console list
  (`VM_REFUSED_LAUNCH_EXES`) still goes to the service as its own `refuse`.
  An item a launch opens may not be a file Windows runs (a script, a
  program, a shortcut, a help file, a registry file, an installer), by a
  path or a web address. The prompts' floor stands as everywhere.
- **The Windows key is his.** In the VM a key or a held key with it is
  refused (`refusedVmKey`): Win+R opens the Run box, Win+X the Terminal.
- **A console is always held.** Any step that writes or clicks in a
  console's window (`CONSOLE_EXES`, outward.ts `consoleRead`: Windows
  Terminal, OpenConsole, conhost, cmd, PowerShell, pwsh, the ISE, wsl,
  bash), one he opened or an app did, is held whatever it says, with what
  it would type on the card; a click counts, since a click in a classic
  console pastes the clipboard. The Run box (explorer.exe's window "Run")
  and Task Manager's "Create new task" are held the same way, told from
  the rest of their apps by the window's title in the read the call is
  judged on, always a fresh one for those two apps (an English image).
- **No grant from it.** Such a read says `grantable: false`; it rides in the
  held act's payload to the Outbox, which offers no grant on it and refuses
  one asked for (`notGrantable`, `NO_GRANT_FROM_CONSOLE`). It holds for a computer
  act's earned grant too (`computerMatcherOf` refuses such a read).

What these still cannot catch, and the image's policies must: a double
click on a script in Explorer or a file dialog; Explorer's address bar or
Start's search running what is typed there; a script inside an Office file
(a macro); a console hosted by conhost that reports as the program inside it
(Windows Terminal pinned as the console closes it); and a window title in
another language.

A box thread's act on a Mac's screen is judged on the Mac and held here,
in the Outbox of the computer the thread runs on, as its other acts are:
the Mac hands it back with the window's picture and runs it on his press
([computer-use.md](computer-use.md) "A send prepared on a Mac"). The box
sends such a thread's act only to a Mac that offers `computer-hold`, and
marks its shell calls `scope: 'work'` on the wire. A step on a page of the
app's browser pane is held the same way (`via: 'page'`,
[browser.md](browser.md) "A job's thread"). That
thread's `security`, `sudo` and the rest of the bridge's always-ask
list stay a prompt on the Mac under full access and under Away, and so does
its `osascript`, save one: Apple's (`/usr/bin/osascript` as argv[0]),
with `-e` text that names only apps in `WORK_LOCAL_SCRIPT_APPS` (Contacts,
TextEdit, Preview) as plain strings and nothing that reaches past them (a
shell, a URL, a network volume or a printer, a loaded script or framework,
raw events, the ObjC bridge, JXA's standard additions or `\u` spellings). That one runs as any full-access command
does (`workFloor`, `osaStaysLocal` in remote/macBridgeRules.ts). Mail,
Messages, Outlook, Calendar, the browsers, Finder and System Events are
not on the list, nor are Notes, Reminders, Photos, Pages, Numbers and
Keynote, whose plain edit reaches whoever shares the list, album or
document. It reads an honest script: the shell is not fenced
(work-scope.md "What the fence does not do").
Its text into a password field is denied on the Mac under Away as it
is here (`req.awayDenies` in `MacComputer.ask`, `AWAY_PASSWORD`).

## Away

`awayVerdict(ask, scope)` (`shared/away.ts`) replaces `awayAllowsKind`. A
thread with no job: as before. One that carries a job: an outward or flagged computer act
is held, unless it stays with him in a thread he asked ("Computer use",
"What stays with him"), where Away answers it as a plain act; text into a password field is denied; `addon_add` and
`addon_remove` are denied; every other card is allowed. No verdict releases
a held act or makes a grant: neither is a card. The held notice
(`Notifier.held`) goes out whether or not he is away, with no approval a
lock screen could answer.

## Where a Work thread in full access still asks

A Work thread starts in full access on every path (`ctx.threads.start`
says `auto`; a composer start takes his defaults, `auto` on the box; a
subagent or a thread it starts takes its parent's mode). Files, the shell
and the box's own tools run without a card. A card, or a prompt on the Mac,
is the rule only for:

| What | Where | Under Away |
| --- | --- | --- |
| `security`, `sudo`, `su`, `doas`, `launchctl`, `defaults write` and kin, `rm -r` of `/` or home, a credential path, an `osascript` that is not local (`workFloor`) | the Mac bridge's prompt, for a box thread's `mac_run` and `mac_job_start` | still asks |
| a Mac read or write of keys and credentials (`macDenied`) | the Mac bridge's prompt | the Mac's Away allows it |
| text into a password field | the computer card | denied |
| `addon_add`, `addon_remove` | the card for an admin | denied |

What sends, posts, shares, books, submits or pays is not on this list: it
is held, which is no card (above). On 2026-11-20 the record of his Work
threads held five Mac prompts in two days, all a local `osascript` on
Contacts, and no card; that row is gone
(`.temp-code/plans/landed/F-work-asks.md`).

## A shared file: "asked" must be his words

`judgeWrite` (`shared/work/because.ts`): on an item other people can see, a
write marked `own` is a suggestion; `asked` writes only when the host finds
the quote in the owner's own messages (`ctx.threads.ownerSaid`); `routine`
only when a grant of that run's routine covers it. A pillar's write tool
calls it. No grant covers a write today, so a routine's run writes directly
only on what he alone sees, and suggests on a shared document or sheet. An
agent's comment on a shared document is refused: its other readers would
read it before he did. LifeOS's bot routes (`/internal/doc/*`,
`/internal/sheet/write`) take a bot's `asked` and `routine` as its own idea:
only main can check his words.

## Results

`ctx.results` (`work/outbox/results.ts`, the table `work_results`, made in
the outbox module's `ensure`) is what a Work thread changed that lasts,
with its way back. A pillar's write on his own files calls
`ctx.results.add({sessionId, kind, summary, account?, ref?, undo?})`, where
`undo` is `{pillar, verb, args, label?}`: a tool of that pillar (`verb` or
`<pillar>_<verb>`), run as the thread that wrote. A send that left makes a
row by itself (the outbox's `onDecided`), with its kind's `wayBack(result)`
as its undo and `ref: {held, open?}`; a mail has none ("Sent mail cannot be
taken back"). A row is listed under the root of its thread's tree
(`root_id`), so a subagent's writes are its root's.

**A batch that ran with no card is one row** (`Results.batched`). An act let
go by `asked` joins the Result of the acts just before it in its thread's
tree: the kind tells them together (`ActKindDef.together`: "Moved 20 things
and made 1 folder in Esports Staff, General; each moved thing takes its new
folder's permissions") with one Undo for all of them
(`files_undo {acts}`, the label "Undo all"). A new row starts after ten quiet
minutes (`BATCH_GAP_MS`), after an Undo, and at 200 acts (`BATCH_MOST`); the
row's `ref` is `{batch: [ids], last}`. His Undo runs the way back as the
thread that wrote, marked as his own press (`ToolCtx.pressed`, set by
`runBack` alone): a move goes back and a rename back, each as a held act
claimed by him (via `undo`), which makes no Result of its own. **The Undo
deletes nothing.** A folder the batch made is left and said ("Receipts was
left where it is: delete it there if it is not wanted"), since a folder goes
with all it holds and nobody named that; a batch that only made folders has
no Undo. The mark lets go only an act that stays with him: `Outbox.hold`
checks `stays` again under `pressed`, so a delete, a send or a share under
the mark waits as ever, and a way back that no longer stays (who can open
the place changed since) is held for his press and said. A thing that
changed since is left as it is. What was left ends the row's summary
("Not undone: …", `NOT_UNDONE`), and the row marks it as data
(`ref.notUndone`), which the window reads first to say "Partly undone", or
"Not undone" when its writers confirmed nothing went back (`ref.went`: the
tool's `went`, and `undoProgress`'s as each part ends, kept on the row from
the first part that put something back, so a restart's row says it too; a
row an older build left partly undone, with no `went`, reads its saved way
back's `back` as something gone, and with nothing to tell by keeps the word
it had: `wentOf`, Sol R7-S7); the
row's own words are cut to leave the Undo's their room (`fitSaid`, 2,000
characters in all), so an older reader of the words still sees them. A way back the disk refused for now (a co-author took the old name
between the Undo's checks and its rename) comes back as data (the act's
`result.ref.refused`, the tool's `refused`), is named there, and keeps the
row's Undo, as does a way back refused whole for now (an identity the
writer cannot read yet, a name taken, one that landed unproved; never a
thing that is not the one the change moved) (`again`: `undone_at` stays empty, `ref.partly`, and no later act
joins the batch). The tool names the acts still to go back (`rest`), and the
row's way back becomes those alone: pressed again, it runs only them, so a
folder renamed twice in the batch, back at its first name, is not looked for
again at its second. Within an act, a thing an earlier press put back is
skipped only because that press recorded it (`rest.back`, by act and the
file's index in its `things`); nothing is taken as back from what lies at a
path. ONE NAME PER FILE (Opus R11-S1): every per-file record of an act —
`left`, `ref.open`, `rest.back`, `rest.ops` — is keyed by the file's index,
the one name that holds from the hold through every press; a key never
changes mid-press, and a file recovered from its writer's journal carries
no listed key at all (its identity and version bind the checked writer).
THE INDEX COMES FROM THE WRITER'S ORDERED CALL, NEVER FROM A NAME (Sol
R12-S2): each writer answers every success (`FileDone.order`), refusal and
missing answer (`refused[].i`) with its index in the ordered call, and
names are display alone — a request's spelling that differs from the disk's
can never drop or collide a record. The batch's words follow the same rule
(Sol R14-S3): what landed or stays open is told by the records' indexes, so
one file is never said twice under two spellings; names stand in only for
rows an older build left without indexes. A row an older build stored keyed these
by listed key or `open:<name>`, or left no index on `left`; it is read into
the index at the act, where its records resolve it (the old-row reader: a
move keeps names, a rename is one thing; one the name cannot place takes a
key no record matches, never another file's index). An Undo under way is
its own mark (`undoing_at`), apart from one finished (`undone_at`, set only
when the way back has ended): a second press finds it under way, a batch
does not grow onto it, and the row is told what is still to go as each act
ends (`ToolCtx.undoProgress`). THE PER-FILE RECORD COVERS THE FORWARD ACT TOO
(Sol R10-S1): a forward move's or rename's file whose answer was lost keeps
its operation id, place and writer on the act's result (`ref.open`), and the
row says it "may or may not have moved", never "not done". His Undo settles
it by that writer's journal before the way back is built: written there, its
receipt comes from the journal's kept answer — the guest's per-file value
(`WriterOutcome.guestValues`), or a host disk's and a paired desktop's own
`FileDone` in its journal row (`told.result`, the entry at the record's
index: Opus R13-O1) — and it goes back through the same checked inverse as
a confirmed file; a confirmed refusal, or no record while the journal still
keeps rows, means the file never left and needs no inverse — an act whose
every record settles so completes its row in plain words ("Nothing had
moved, so nothing needed undoing", Opus R13-S1); one no writer can answer
for keeps its record and the Undo, said so. Each file keeps its own record of its way back
(`rest.ops`, by act and file, Sol R7-S3; a row an older build stored one slot
per act — `{op, keys, host?, open?}` — is read too, expanded per file on the
press with the Result's host standing in, and with no start time a journal
that holds no row for it stays unknown rather than "never began": Sol R8-S3,
tools.ts `perFile`): the operation id of the inverse
that carries it (`undo:<uuid>`, its writer's journal id), its place in that
call, the writer's host and when it began, written to the row before the
writer is called and cleared for that file once the writer answers for it.
A journal is asked only of the writer that took the op (Sol R9-S3, R10-S3):
each op records its writer as it starts (`work_files_ops.writer`), and the
tag survives a lost answer (the row stays as `lost`, reclaimed by the same
id), so a stopped host-disk write is never settled by the guest's empty
journal, and an op with no row here (a dispatch that never began) or an
unknown writer never asks an unrelated VM — the first may go now, the second
stays unknown;
an answer that was lost, for the whole call or one file of it, keeps that
file's record, whatever later presses do with the act's other files. A move
whose files left two folders goes back as one inverse per folder, each with
its own folder's identity (Sol R7-S5). A later press asks the writer's own
host first (`writerOutcome`, `work.files.outcome` on another host): its
journal (`running` while it is still under way there), and where that says
nothing or names a file unknown, the guest's journal per file
(`files.outcome`). A file is then written (recorded back, never asked
again), not written (its writer refused or failed it, or holds no row for it
while its journal still keeps a week of rows, since both write theirs before
they write anything: it goes now), still running ("A2.txt is still going
back, so nothing more was done to it for now."), or unknown (no row past
that week, a stop mid-write — the guest's own `stopped`, a record it cannot
read (`unreadable`), a writer that cannot be asked: "It is not known
whether A2.txt went back, so nothing more was done to it."; Sol R8-S5). Only a file not
written goes again; the others are never tried blind, and the Undo stays to
ask again. After the
last act the row's completion is the one statement. A stop in the middle is put right at the next
start (`Results.recover`): what went back stays back, the row says "A
restart cut this Undo short. Press Undo for the rest." (`UNDO_CUT`) and keeps
its Undo, which runs again nothing that ended. The return from Away shows the
Result the host answers for its Undo, by the same rule as a thread's Results
(`undoneWord`), its Undo kept while the host keeps it: the title is the
Result's own words, the row's line says "Partly undone: <reason>" (or "Not
undone: <reason>"; "Undo unconfirmed: <reason>" while no writer has confirmed
anything and the outcome is unknown — `ref.unresolved`, set while files'
records stay open, derived again by boot recovery from the saved records, and
cleared once a writer answers: Sol R9-S5, R10-S2) whole on
hover; the thread panel's row and its toast (renderer results.ts
`resultLines`, `undoToastWords`) and the phone's Results and Away
(ResultRules.swift `word`, `lines`, `rowWords`) read the same mark, the Undo
kept; and the row follows the live Result (`useLiveResult`), read again from
the host as Review opens, when the host's link comes back, and when a press is
refused for a count that grew (`rereadResults`, by id with
`work.outbox.results {ids}` however many newer Results the host holds, into
the cache pushes write; an answer is dropped for a row a push told of while it
was asked, or one a later-begun read has told already: Sol R7-S6). `work.outbox.undo` takes `shown`, how many acts the batch held as
his window drew it: a batch is undone only as it was seen, so one that grew
since is refused (`BATCH_GREW`), and so is a press that names no count
(`BATCH_UNSEEN`; the phone sends its count too, `WorkHost.undo`). The batch's words count
what each act landed (`result.ref.left`) and keep the names of what was not
done ("…; not done: a.txt, b.txt"). A thread cannot run this way back:
`files_undo {acts}` answers only to his press (`UNDO_HIS`), and the tool's
answer for a change with no card names no Undo of the thread's own.

| Method | Needs | |
|---|---|---|
| `work.outbox.results({sessionId?, since?, limit?, ids?})` | read | a thread's, or every one since a time (the return from Away), newest first; `ids` reads the named rows alone, so a listed row refreshes however many newer ones the host holds |
| `work.outbox.undo({id})` | approve | runs the way back once: claimed by one `UPDATE` before the call; a call that fails gives the claim back; a thread is refused |

Both push `work.outbox.result` (to keys with read) when a row is made or
undone. The names sit under `work.outbox.*` because the router hands a
pillar only its own prefix.

## The screens

One lazy chunk, `work-outbox` (`src/renderer/src/work/outbox/`), nothing of
it in the first paint. `store.ts` keeps one list per host with Work on,
merged as the rail merges threads, from `work.outbox.list` (waiting and
done) and `work.outbox.grants`; the work-shell chunk imports it so the
rail's count follows the `work.outbox` push from boot. No screen reads
LifeOS's `outbox`; every press goes to the host that holds the item, and a
LifeOS item's Send carries `rev` = its `updatedAt` as shown. The page's
keys E (Edit), D (Discard) and Esc (clear the ticks) are rows of the Work
group in Settings → Shortcuts, "In the Outbox"; its tips read them with
`shortcutFor`, never a typed key (lib/menuShortcuts.test.ts).

What the store asks (the perf pass's M2; `outbox/store.dom.test.tsx`):

- A `work.outbox` push patches the rail's count with no ask. While a reader
  shows the lists (the page, Today, Messages, Away), one read follows every
  push within 500 ms (`JOIN_MS`), with one notify; with none, the host's
  lists are marked stale for the next mount. A thread on screen counts as
  a reader of the push too: its strip asks whether its tree wrote a send
  that waits (`sendWriters`, lib/threads/sendWriters.ts, outside the
  first paint's Work rows), and the store names the sessions that wrote
  what `needsHim` beside the count. The first such thread reads a host a
  push left stale.
- Only the Outbox page (`useOutboxPage`) reads Done (`show: "done"`), the
  grants and the offers; every other reader (Today, Messages, Away) reads
  what waits alone.
- A mount reads only a host that is stale (`loadOutbox({ifStale: true})`):
  marked by a push, failed, not as deep as the page needs, or read more than
  30 s ago with no reader listening since. A press, a reconnect and Retry
  read at once.
- A row keeps its object while its `updatedAt`, state, `decidedAt` and
  `dismissedAt` stand, and the list's rows are memoised (Lists.tsx `HeldRow`
  and `DoneRow`, with the page's `onPick` and `onTick` the same functions
  for its life): a read that changed one item draws that row alone.
- A thread's open requests (`work.outbox.requests`, Asked in threads) ride
  every read of a host, joined and counted with it; the asks the requests
  store and this one make on one event (the boot, a reconnect, Away's
  reread) are one (requests.ts `loadRequests` joins an ask out from the same
  turn; a later one, for a push, asks again after it).
- A detail is one ask while it is out (`fetchDetail`, keyed by the item and
  its `updatedAt`, forgotten once it answers, so a detail mounted again
  reads afresh): the held detail's whole read, a computer act's picture
  (parts.tsx `usePicture`), the ticked mails' quote check (Ticked.tsx) and a
  Done act's way back share it; `work.outbox.get {ref, results: true}`
  answers a decided act's Results with it, and a host whose answer carries
  none is asked `work.outbox.results` on its own.

- **The rail's Outbox row** (M8's) shows whenever a host has Work on, with
  the plain muted count; it opens the Outbox page (`shell.openOutbox`,
  `outboxViewOpen` in stores/shell.ts, a page like the Inbox).
- **The Outbox** (`OutboxView.tsx`, prototype A of plan XlwEfoGIGIKa) on
  the Inbox frame: Waiting and Done over the list, the item or the summary
  on the right. The order and the words are plain functions in
  `waiting.ts` (waiting.test.ts):
  - **Waiting's order** (`waitingSections`): Not sent (failed, oldest
    first), Starts soon (a calendar act whose event starts before the end
    of tomorrow, read as the host's `by` reads it: `startsAt`), then one
    group per thread (a routine's run is its own group) by the job's rail
    order and then the group's oldest item, then Scheduled (the sends he
    timed, soonest first, uncounted). A group's heading is the job's dot,
    the thread's title at 12px medium and the job's name muted (it gives
    way first); with no thread, the job's name alone. Select N shows on the
    heading's hover when more than one row may be ticked. A group over five
    rows shows four and "N more". An out-of-date item stays in its group.
  - **A row** is one 32px line (`Lists.tsx`): the kind's glyph (the red
    mark for a failed send, the working dot while sending), the act, what
    it is about muted (it gives way first: at 64px or more, else dropped
    whole into the line's hidden second line, never a stub; hidden under
    640px), and one trailing word (`rowSide`): the event's start in the
    foreground (Starts soon), when it goes (Scheduled), "Out of date",
    "Sending", "Changed" (the thread rewrote it), else when it was held.
    Never amber. Rows of one act keep their time beside what tells them
    apart. A thread group's title stands on its rows' words (the dot 4px
    before it). An item opened from elsewhere (a toast, Today, a
    transcript's held row) is picked and its row brought into the list's
    view, at the nearest edge, with no motion.
  - **The detail** (`HeldDetail.tsx`, also Today's sheet): the facts line
    (the job's dot and name, "from <thread>" or "from the routine <name>"
    as a link that opens it, when it was held), the act as the title, the
    host's `effect` sentence at 14px, then the notes that apply, one line
    each with a 14px glyph (`ItemNotes`): "Not sent. <why>" (the red mark,
    a refused press the same way; a change to files says the host's own
    words and the presses its bar offers, "Windows did not move X: a program
    has it open. Nothing changed. To try once more, press Move again; to
    drop it, Discard.", and one that may have happened says "It may have
    happened: look at the file first, then press Move again or Discard.",
    beside "Look at the file first"; `itemFailWords`), "Out of date. <why>", "The thread
    rewrote this at 9:20 AM." with Show changes, a link in the note's
    words that starts on their edge when it wraps (`changed.first` from
    `get`; the fields that moved and the body's words out and in,
    `changesOf`, drawn in the thing's own slot in place of its view, never a
    second copy: the fields in the view's order, each address muted after its
    name, the files under the body, and Send stays live while it shows),
    "<Name> wrote back at 8:12 AM, after this was made:
    “<line>”" (`replied`, from `get`), "Goes <time>" for a timed send (in the
    zone he named first, this window's after where they differ), and
    a computer act's screen. Then the thing as it will arrive (the kind's
    view, "Kind views" below). Every item is read whole with `get`; only a
    LifeOS mail's Send waits on that read.
  - **The verb bar**: Discard at the start; Edit; the primary verb joined
    to a menu (`SendSplit`) with Send later (In an hour, This afternoon
    while the morning lasts, Tomorrow morning, Pick a time…; only when the
    item carries `later`) above the grant row ("Send and stop holding ›
    <grant>", only for a key that may make one). A failed item leads with
    its refusal and reads Send again; one whose failure will repeat as it
    stands (`clearsByItself` false: too large, refused) makes the fix primary:
    Open the thread when the refusal is about its files (`aboutFiles`; the
    editor cannot change those), else Edit, else Open the thread, with Send
    again in the fix's menu (`FixSplit`, as Send later sits on Send's), so the
    bar fits a 400px window (a change to files keeps its own "<Verb> again"
    first: what refused it, a file open in a program or OneDrive at work, is
    put right outside the app); one that may have gone keeps "Check Sent first" and his own
    Send again. An out-of-date item's bar is Discard and Ask the thread again
    (`work.outbox.askAgain`). A scheduled item's is Cancel send and Send now
    (`cancelSend`, `sendNow`; a Mail-scheduled LifeOS mail from before the
    state takes `work.mail.cancel`).
  - **Edit** turns the fields and body into inputs where they stand, on the
    views' 72px label column; the bar reads Cancel and Save (⌘S). The host
    keeps the account, the server and the thread.
  - **Discard** opens a popover over its button with one optional field,
    "Why, for the thread" (≤ 500), and Discard; ⌘↩ in the field discards.
  - **After a press** the toast says what happened. A LifeOS mail LifeOS
    still holds carries Undo (`work.outbox.undoSend`: back in Waiting); a
    kind whose Result keeps a way back carries Undo (`resultOf`, Results'
    undo). Nothing else has one. The next row down takes the pick.
  - **Ticks** (click, X, Shift-click or Shift+X for a range, Select N)
    turn the detail into the summary list (`Ticked.tsx` over
    `SummaryList.tsx`): one head sentence of what goes (`summaryHead`:
    "Send 4 mails to 4 people, post 1 message and accept 1 invite"; an
    add-on's call that names its people counts as a mail there, and one that
    names no one says its tool and add-on, "Echo with League, 3 times"), a row
    per item with its tick, glyph, act, about and a chevron that opens it in
    place (sentence, notes and the thing, no border and no rule over it). A computer act, an
    act read from a live screen and a LifeOS reply that quotes its mail
    (read whole) say "Open to send" and stay out of Send N. The bar is
    Clear, Discard N (the same popover) and Send N joined to Send later
    (when every item may wait). The press is one `work.outbox.decide` per
    host (`decideMany`, `via: outbox`), which waits as long as the host's
    work (`decideWaitMs`: a minute and 15 s an item, at most ten minutes;
    the host runs them in turn, 25 took 99 s), never a read's 30 s. Each
    row shows the working mark until its own act ends, read from the
    host's `work.outbox` push of that item (`settledBy`), then a check and
    what happened ("Queued in LifeOS", "Posted"), or the red mark and its
    own reason (a plain send's check alone); the bar counts them, a 4px
    `Progress` and "9 of 25". An answer lost or late fails nothing: each
    row still open is read from its host (`work.outbox.get`, every 3 s and
    on each push and reconnect) until it settles; a row the host never
    reached reads "Not started" (muted) once no row has moved for 30 s,
    and one whose host stays out of reach five minutes reads "Not known
    yet". No row reads failed unless its own row on the host failed
    (pressMany.dom.test.tsx; on 2026-12-02 the 30 s limit marked 25 rows
    "did not answer" while the host sent 23). Once every row settled the
    ones that did not go lead, each with its reason; the head
    sums them as they are, "Sent 2, queued 3 in LifeOS, 1 not sent"
    (`resultsHead`), and Send N again takes the ones that failed and still
    stand at the revision their result showed (`Batch.revs`), with it; one
    whose words moved since, or that may have gone, opens in its own detail
    ("Open in the Outbox"), never a retry on the old result. M5's
    request card draws the same `SummaryList`; while its request is read it
    is the card itself drawn from a sample (its head, the ask, the
    `SummaryList` with two rows, Not now and Send held), in Skullet's bones,
    so nothing moves when it lands.
  - **Done** (`DoneList`, `DoneDetail.tsx`): what went, what he discarded
    and what went out of date that he put away (`list({show: 'done'})`), by
    day, newest first; a row's trailing slot says "Discarded", "Out of
    date", or what LifeOS did with a mail: "Queued in LifeOS for 12m",
    "Back in drafts in LifeOS", "No longer in LifeOS" (each at every width,
    the queued or stopped mark in the glyph's place), so a mail put back
    never reads as sent. The head says who decided (`whoWords`): "by
    you", "from another device", "by the grant …", "from your approval in
    <thread>" (`via` `request:<id>`), "scheduled by you". A discard shows his
    words ("Discarded. You told the thread: “…”"). While its computer's link
    is down every press that goes there is held in place (Send, Discard and
    its key and open popover, Cancel send, Ask the thread again, Edit's
    Save); the link's line above says why. The Result's way back,
    "Sent mail cannot be taken back", and the earned grant's line
    (`OfferLine.tsx`) as before; the toast that earned it opens the item
    in Done.
  - **Keys** (only while the page has focus, never in a field, menu,
    popover or dialog; through lib/keys.ts): ↑/↓ and J/K move the pick and
    the focus together (the focus alone while rows are ticked); on a narrow
    page they keep the list on screen and open nothing over it, Enter or a
    press opens the picked item, X ticks,
    Shift+X ticks a range, E edits, D opens Discard, L opens Send later,
    ⌘↩ (Ctrl+Enter) presses the primary verb, Escape leaves an edit, then
    the ticks, then the page. The list is one tab stop (the row focused
    last, else the picked one). Key caps show only in tooltips (`Tip`).
    The held item's "from" thread press takes 24px over its 16px line (an
    `::after`), as does the request card's (`threadLink.dom.test.tsx`).
    Nothing moves on a key.
  - **States**: while the first read is out, the list is the tab's own
    `WaitingList` or `DoneList` and the detail its own head and a mail's
    fields, each drawn from `outbox/samples.ts` in Skullet's bones
    (docs/agents/loading-bones.md); the rows land over them. "Nothing held"
    (no second line); "Not known yet" while a host did not answer, its row
    over the list with Retry; "No longer waiting" when another press
    decided the picked item; under 640px of page the list and the detail
    take turns, the detail's top row going back. Grants is a sheet, as
    before; a grant's name and its "Made …" line wrap whole, never cut. Until every
    host's grants have answered (the store's `grantsRead`; a read of what waits says
    none of them) an empty sheet draws its own grant rows from the sample as bones, never "No grants". A failure inside an answer is worded by `failWords.ts`.
- **Results** (`ResultsSection.tsx`) is a right-panel section of a Work
  root thread (`results` in lib/rightPanel.ts, the outbox glyph), listed
  only while it has a row: "Can undo" and "Can't undo", each row with its
  way back. The panel never opens on it by itself: the thread's head says
  what it made (work.md "What a thread left him").
- **The held line** (`heldOf` and `HeldLine` in
  surfaces/transcript/ApprovalCard.tsx): a call whose answer is "Held as
  item N: …" is one quiet line in the call's place (ActionRow draws no call
  line over it), the Outbox glyph, "Held" then the act, all muted, since
  the thread's head lists what waits; it opens the Outbox on that item
  (`wantOutbox({environmentId, n})` through lib/outboxWant.ts, the first
  paint's door, with the thread's host).
- **The thread's head** opens a held item in a sheet whose body is
  `HeldDetail` (`alone`, `via: 'outbox'`), as Today's does; its press is the
  Outbox's own `decide`.
- **A thread's request** (`RequestCard.tsx`, `requests.ts`): the
  transcript draws an `outbox_request` call (`isOutboxRequestBlock`,
  surfaces/outboxRequestBlock.ts, the parse in the chunk) as the card from
  the Outbox's chunk, reading the request from the host its result names
  (`request.get`) and kept current by the `work.outbox.request` push. A row
  with a receipt starts ticked; a changed one starts unticked, "Changed
  since asked", and opening it asks `request.view` for a fresh receipt, then
  he ticks it. A tick is bound to the receipt it was given for (`absorbRows`):
  a copy that marks the row changed, or gives it another receipt or none,
  leaves it unticked; a row's first receipt, unchanged and open, starts
  ticked when it arrives, though the first copy drawn (a push, the list) had
  none, and the card asks `request.get` again while a copy lacks them. His
  press is `decide({request, receipts})` with the ticked rows' receipts alone
  (Send N, Discard N, Approve N when the actions mix; "Send 2 of 3" when
  fewer are ticked than were asked, so the press never disagrees with the
  request's name in the head), or one row by itself: a row opened in place
  carries its own "<Verb> this one" and Discard (`discard`); a later send's
  row reads "Goes <time>" and offers "<Verb> now" (`now`) in place of
  "<Verb> this one". Return presses
  the ticked rows while the focus is inside the card and not on a button,
  a field or a menu (a tick is a checkbox, so Return there presses too).
  While a press of several runs the bar is a 4px `Progress` and "5 of 17",
  each row spinning until its own end arrives by the request's push. The
  rows he left stay ticked and pressable on the same card; a row a later
  ask joins while the card is up starts unticked (`firstMarks`), so a
  press meant for the rows he read never takes one he may not have. Not now is
  `decline`. "You asked" shows only on a request from before, when a
  thread still quoted him. Once every row he pressed went, the card folds to one line,
  what happened and "by you at 9:41 AM"; with any that did not go it stays,
  those rows with their reasons, and the head names the rows he left out
  ("Sent 9, 1 left out").
  Results land per row; then "by you at 9:41 AM" (the card that pressed says so though its window pressed through a
  paired key, `owner:remote`; another window says "from another device") and, for rows that did not
  go: Send again (`decide` with `many` and the revision his press attempted,
  which the card keeps) for a Send; Pick a new time… (a dialog that says
  when it goes, then `decide` `later` with `many`) for a Later; and Open in
  the Outbox, never a retry here, for a row whose item stands at another
  revision than the press attempted (though its copies agree), whose press
  this card did not make, or that may have gone. Not now,
  void and a refused ask are one muted line. Never the warning colour
  (RequestCard.dom.test.tsx holds it). The Outbox lists open requests first,
  in **Asked in threads** (one row each, its items not again under their
  thread); its detail is the same body with the bar (Not now, the press,
  ⌘↩). An untouched page picks a request that comes to lead. A request has
  one name in his words on every surface (`requestName`: its rows by kind),
  the card's head included; the press counts what is ticked. A discard row
  leads with "Discard"; a changed row shows an empty, disabled tick. The
  card stands alone in the transcript (`standsAlone`), never under a "Used"
  line. While the Outbox is the page, held work's digest toasts step aside. Today's
  Waiting on you and the return from Away read `needsHim` and show an open
  request as one row that opens it in the Outbox (`wantOutboxItem('request:<host>:<id>')`),
  its items left out.
- **Back from Away** (`AwayList.tsx`, mounted by chrome/AwayReturn.tsx):
  while a host has Work on, Away turning off gathers each host's tally for
  three seconds, then reads each Work host's Outbox and its writes since
  that host's stretch began (`work.outbox.results {since}`, sends left
  out). One toast ("Held 7, decided 4 without you, 2 failed") that stays
  until pressed; Review opens one dialog in the order he must act: Held
  (by workspace, each with its verb, Send N per workspace), Failed (Send
  again), Decided without you (each thread and its count, Open), Written
  on your files (Undo). With Work off the return is what it was.

### How he is told (the digest)

The Outbox raises no notice of its own. What it has to say goes through
`ctx.tell` (work/outbox/tells.ts; docs/agents/work-digest.md), and the
digest's rule decides whether it interrupts:

- **A held item** is `outbox.held` (group `held`), "Held: Send to Dana Lee:
  Re: budget", key `held:<ref>`, opening the item. It waits for the day's
  digest unless its kind has a clock: `ActKindDef.by(payload)` answers the
  moment after which a press is too late, and only `calendar.op` and
  `office.calendar.op` answer (their event's start). An invite for an event
  that starts before the next digest interrupts; when a thread made the
  item, that notice goes out on the thread through `Notifier.held`, so the
  phone opens the Outbox item as it always did.
- **An item that went out of date** waits as a held one does: `outbox.held`,
  "Out of date: …", until he puts it away. A computer act never waits so: it
  is put away as it goes stale.
- **A send that failed** is `outbox.failed`, "Not sent: …" with the error
  as its second line, key `unsent:<ref>@<decidedAt>` (the press it
  failed on; a LifeOS item with no press here is `unsent:<ref>`), so a
  retry that fails again is a new failure he hears of; the earlier attempt's
  row goes before it is told, so the banner names the one item. Its clock is the
  press, or for a LifeOS item its last change, so it interrupts: he
  believes it went. One found a day old (a
  host that just came up) waits for the digest instead.
- **A grant he has earned** is `outbox.offer` (group `system`), "You could
  stop holding …", opening the sent item it sits beside. It waits.
- The ledger is kept in step 250 ms after any Outbox change (`syncTells`):
  every held item, failed send and offer is told as it stands (the ledger
  changes nothing for one it holds in the same words; a LifeOS draft first
  read at boot, or an invite edited to an earlier time, is told), and an
  item sent, discarded, stale or decided on another device is done
  (`ctx.tell.only`), so its row and its toast go. What LifeOS holds is
  pruned only once its watch has answered (`loadedTables`), and nothing is
  pruned from a read of 500, which may be cut short.

He can set held items louder or quieter in Settings → Digest (Tell me about, Things waiting for me). The
Outbox count in the rail and the thread's own row say what they always did.

### On the phone (milestone 46)

The phone lists, opens, edits, sends and discards held items and reviews
the return from Away (docs/IOS-DESIGN.md "Work on the phone",
docs/agents/ios-client.md "Work on the phone"). It reads the same wire:
`work.outbox.list/get/send/discard/edit/grants/ungrant/rules/setRules/results/undo`,
the `work.outbox` and `work.outbox.result` pushes (both now in
`RemotePushSchema`). A relayed lane carries every Outbox method to the
host whose item it is on the link alone (an empty `OUTBOX_RELAY` means
"carried", which contract-relay.test.ts pins). A held act's notice carries
the item (`tc.held` in the APNs payload, `held` on `relay.notice`) and
keeps the Open category, through the hub as well once it is deployed
(infra/hub validates `held` as one of the two ref shapes). The phone's Send
waits five seconds with Undo before it reaches the host; nothing has gone
while it waits. The phone also makes a grant from a held item's Send menu
(`work.outbox.grant`, the desktop's `grantFor`), opens a thread's held call
in place, and shows a thread's Results with Undo.

Outbox 2 (M6) gave the phone the desktop's Waiting: the list in prototype
A's order (Asked in threads, Not sent, Starts soon, a band per thread by
job, Scheduled; `OutboxModel.waitingSections`, the port of waiting.ts),
the item's `effect` and notes, Discard with "Why, for the thread"
(`discard {reason, via: 'phone'}`), Send later for a kind marked `later`
(`decide {items: [{ref, do: 'later', at, zone, rev}], via: 'phone'}`),
Cancel send and Send now on a scheduled item, Ask the thread again on an
out-of-date one, and a thread's request as one sheet (`requests`,
`request.get`, `request.view`, `decide {request, receipts}`, `decline`, and
the `work.outbox.request` push into `WorkHost.requests`), opened from the
list, from its notice (the tell's key `request:<id>` in `tc.work.tell`,
`PushTarget.request`) and from the thread's card (the tool's
`{outboxRequest: {id, host}}`, `OutboxModel.requestOf`). Every phone Send,
Send later, Send now and a request's Send waits the phone's five seconds
with Undo before the host hears it. A request claimed with its items still
going reads `running: true` (requests.ts keeps the claimed ids in memory
while `decide` runs), and no item it has not reached is called "not
started" until the press ends; the end is pushed. `undoSend` is in the phone's wire
(`WorkHost.undoSend`) but no screen offers it yet: the five seconds come
first.

## Kind views

Each kind's view is its own lazy chunk in its pillar's folder, named in that
pillar's `act.ts`, and draws the thing as it will arrive. Its words come from
`kindRows` (acts/kindRows.ts), so every rule there holds: words exactly as
they go, words that read alike quoted with their escapes, no ids, paths or raw
JSON. A payload a view cannot read takes the generic view, so nothing that
goes is hidden. The shared parts are in acts/ActParts.tsx and acts/ChangeView.tsx.

- `teams.post` (browser/TeamsPostActView.tsx): the post under a 12px line
  that names its chat, his name over its words; opened in place under a row
  that already names the chat (the summary list, `UnderItsAct` in
  acts/underItsAct.ts), the post alone.
- `chat.reply` (messages/ChatReplyAct.tsx): the same shape; a place line
  (the service, the account or workspace, the conversation) only where it
  adds the account or workspace the title ("Reply in Slack to Dana Lee")
  lacks, and the message it answers quoted over his name.
- `office.edit`, `google.edit` (office/EditActView.tsx,
  google/EditActView.tsx): the app and account, then one block per change,
  parted by hairlines: where, the words taken out muted and struck, the words
  that take their place.
- `share.google`, `form.publish`, `frameio.post` (google/ShareActView.tsx,
  forms/PublishActView.tsx, frameio/PostActView.tsx): their rows on the 72px
  label column, then any body under a hairline.
- `msform.make`, `msform.publish`, `msform.move` (msforms/FormActView.tsx): the form in
  words as the host wrote it from what the press checks.

No held kind carries a sheet's cells yet; when one does, its view is a
Cell, Now, After table.

## Not built here

A view of its own for a portal's submit, an Outlook mail, a computer act and
an add-on call: they show in the generic view. A box thread's computer act
held on a Mac and pressed from the box. A held row moving with its thread
to another host: it stays on the host that held it. A card skipped for a
Claude thread's add-on call that will be held (in `safe` it asks, then
holds).

## What a press costs the host

Every change to an Outbox row (a hold, a claim, an end, a discard) drops the thread records' map of what waits by
root (work/threads/record.ts `heldChanged`) and says that root's meta again, and the next decoration of a Work root
builds the map once from one `outbox.list`. Inside an Outbox read, a thread's parent, scope or workspace is read from
its undecorated row (`rowOf`, work/sessionRow.ts over sessions.ts `SessionRegistry.rowOf`), never through
`registry.get`: `get` decorates, a Work root's decoration asks its outcome, and the outcome reads the map. Until Dec 2
the canvas's `paneOf`, the Outbox's `rootOf` and `scopeOf` went through `get`, so the build re-entered itself once
per item down to the end of the stack; `heldMap` now also answers a read made during its own build with an empty map.
The open requests' count by root (`askingMap`) has the same guard, and a request's placement reads its thread's
undecorated row (`alive` in outbox/ctx.ts): `requests.open()` checked each request's thread through `get`, so with a
request open on a root, a press beside it overflowed the stack ("Maximum call stack size exceeded" in box's log, J82
on Dec 3) and a read of the request got no answer.

On a scrubbed copy of the box's database (17,611 threads, 60 held `file.act` items, their host out of reach), before
and after: one discard 1,064 ms → 5 to 7 ms; a press of 25 held the loop 114 s at one stretch → done in 89 to 132 ms,
with no loop sample reaching the stall log's 150 ms and about 7 ms of JavaScript an item by the profile; RSS +1.3 GB →
under 10 MB. The same cost lay on every Work action that
changed a row or decorated a Work root: a thread's hold, a Result, a request, a Work tool call's `scopeOf`, the session
list. `work/outbox/pressCost.test.ts` holds a discard under 50 ms and a press of 25 under a 100 ms block on the real
registry and mount, seeded with 6,000 threads and 60 held items, and counts the Outbox reads each makes.

## Proofs

Offered grants: `work/outbox/earned.test.ts` (the reading, the count, and
the offer on the real hold: each way it must not appear or be taken).
Look: `bun run ui:preview src/renderer/src/work/outbox/Outbox.preview.tsx#OutboxPreview --props '{"state":"offer"}'` (also `plain`).

The screens: `work/outbox/{model.test.ts, OutboxView.dom.test.tsx,
screens.dom.test.tsx}`, `surfaces/transcript/ApprovalCard.dom.test.tsx`
("the held line"), `chrome/AwayReturn.dom.test.tsx`, `lib/rightPanel.test.ts`.
Results on the host: `work/outbox/results.test.ts`.

The hold:

`work/outbox/{store,outbox,lifeosHeld}.test.ts` (the rig in `rig.ts` runs
the real add-on host with a real child and the fake MCP server, and reads
what reached the server off the wire); `shared/computer/outward.test.ts`;
`computer/run.hold.test.ts`; `sessions-away.test.ts`;
`addons/tools.test.ts`; `addonStore.test.ts`; `remote/macBridge.test.ts`;
`computer/bridge.test.ts`; `shared/away.test.ts`;
`shared/work/because.test.ts`.

Only what leaves him: `shared/work/leaves.test.ts` (which acts stay),
`work/provenance.test.ts` (a thread he asked), `work/outbox/noCard.test.ts`
(the release on the real hold, a row that did not go, his press already
made, Away), `work/files/noCard.test.ts` (a 20-file tidy with no card and one
Undo, his Undo that deletes nothing, a delete's one card with each file named, what still waits),
`work/outbox/RequestCardLeaves.dom.test.tsx` (the names under a deleting row,
the offer on the card). Look: `bun run ui:preview
src/renderer/src/work/outbox/RequestCard.preview.tsx#RequestPreview --props
'{"state":"deletesMany"}' --fresh`.

## When a read or link fails

A held item stays open when the link to its computer drops. Send and its other send times wait for that link. The Outbox names the computer once and gives that link one Retry. A detail read that fails on its own can still offer its own Retry.

## Guest links: made at once, sent on his press

Until 2026-11-30 a thread's `guest_link` was a held kind, `share.guestLink`:
nothing was made until his Create, and its address was shown once, to him.
His Unify job showed the cost: the thread could not put a link in the draft
he asked for, and told him Docket had none. Now `guest_link` makes the link at
once and answers its chip, `[[guest:<id>]]`, never its address
([work-guests.md](work-guests.md) "A thread's link"). Why this is not a weaker
hold: a link lets nobody in until its address reaches a person, and the only
way an address reaches a person is in something sent, which is held as every
send is.

- The thread never holds the address: its answers, every Work tool's and
  add-on's answer, its reads of other threads and of its children, and the
  app's notices read an address as its chip (`maskGuestAddresses`,
  src/shared/work/guestChip.ts). It can make, list and revoke its own job's
  links; widening one or a later end is a new link.
- At his press the host puts each chip's address in its place in what goes
  (guests/fill.ts): his own Send, the hold's `mail.send`, Send later, a chat
  reply. A chip whose link is revoked, ended, unknown here or broken stops the
  send in words, and LifeOS refuses a raw chip on every road of its own.
- A mail or reply that carries a chip fits no grant (`mailSendKind.matches`),
  a grant's run of one is refused, and Away releases none: one press of his
  sends the mail and lets each guest it names in. The held mail says each
  link above its Send ("Q3 budget with Ken Ito: Edit, ends Dec 29").
- A `share.guestLink` held from before still waits for his Create; after it
  the thread is told the link's chip, and the item's Copy address asks the
  host for the address every time.
  `outbox_list` says of one "superseded by guest_link: make the link
  directly", `outbox_request` refuses it, and the thread's own `guest_link`
  for the same thing and guest withdraws it (`HeldStore.supersede`: stale,
  dismissed by the host, out of `needsHim`, never run).
- **The code mail of a gated link is not held.** A link that asks who its
  guest is mails six digits to a guest who asks
  ([work-guests.md](work-guests.md) "The code"). No press could come in the
  ten minutes a code lives, so the press that counts is the one before it:
  no code is mailed for a link until he made it, set its rule, sent its
  address or copied it himself (`covered_at`). The mail's words are fixed in
  LifeOS (`guestPublic:sendCode`): no thread, guest or tool writes any of
  them, a thread has no tool that asks for one, and the caps are counted
  twice (main's by link and mailbox, LifeOS's by link, address and day). It
  fires no routine of his and shows in the job's Sent mail, to him alone:
  no key of a thread reads a code mail
  ([work-lifeos.md](work-lifeos.md) "The code mail of a guest link").


## Grants for one workspace

The home keeps `work_addon_grants` by sector and add-on ID. Each row also
records the workspace ID, a digest of the spec and credentials, and time. A new server at the same
name or a new job in the same sector needs its own grant. Deleting the
workspace drops its grants. The grant carries no tool rules. The existing
`work_outbox_tool_rules` still apply per add-on on that home.

For a workspace grant, Held sets `waits` on the act. Neither Away, a
matching Outbox grant nor automatic approval can release it. The send
checks access, the server and the tool again. Off stops a pending send.
A changed description or schema cannot loosen a rule. Off still
refuses and any other changed rule holds until the owner reviews it.
The home sends that same decision to a stand-in.
The owner can still set Runs, including on writes. Treat any text read
by the thread as a possible trigger for such a tool. These checks cover
the app’s tools. They do not restrict shell commands or network access.

`workspaceServers.ts` counts distinct tool calls in hot and cold events
over the last 60 days on this home. It includes the job and its linked
local repos, skips partial calls and returns counts alone with the proposed
rules. It uses read hints, explicit development write names and a list of
live operations that must stay Held in suggestions. It never infers that
a frequent write is safe. Suggestions leave the stored rules alone.
