# The sister of a master

A master thread works on its own; asking it a question breaks into its work. The sister is a second session tied to
one master that answers: where a thread is at, what landed, what needs him. She reads the batch and can do
nothing to it; her one act files a page of her words into the master's Resources ("Her one act"). Plan: `.temp-code/plans/r7-sister-and-work-log.md` (part M of round seven). Slice S2 is built: her
session, her reads of the board, the log and the batch's threads, her prompt, and her face in One Docket. Of S4, the
living page (look B, without Keep and Update) and Tell the master are built.

## What she is

- **A root session with a tie.** `sessions.sister_of` holds her master's id (db.ts); a partial unique index allows one
  live sister a master. She has the master's project or workspace and folder, thread type `chat`, no `parent_id`,
  no `master_id`, no `started_by`. The tie is no field of `SessionMeta`: the store keeps a map of it
  (`Store.sisterOf`, `sisterFor`, `sistersOf`) and the registry asks it (`SessionRegistry.sisterOf`).
  `sistersOf` is asked on every push of a master with no live sister, so it reads its own partial index
  (`sessions_sisters`, archived ones too), never the sessions table.
- **Made at his first question.** `sister.open { masterId, text }` makes the row (`Sisters.open`,
  src/main/server/sister/open.ts) and sends his words. Opening the face makes nothing.
- **Her model** is his pick, kept in the setting `sister:<masterId>` on the master's computer
  (`SisterPick`, src/shared/sister.ts): "same as the master" (the default: she follows the master's model, effort,
  1M window and fast mode as they change) or a named Claude model with its own options. A master on a harness she
  cannot use (Codex) gets her on the Claude model his New threads set names for the master's workspace, at its
  effort, if it is one he runs now (`CURRENT_CLAUDE_MODELS`); else on the newest of those (never the catalog's older
  default) at its own effort; 200k and standard speed either way (`sisterFallback`). A change to that set shows in an
  open pane at its next read; her next answer uses it at once. `Sisters.runsOn` resolves the pick at each
  question, and an option the model lost since (a catalog change) is dropped there. What each option changes:
  - **Model**: the `--model` her next turn starts with (`send`'s model, and `tune` before it when it moved).
  - **Effort**: the turn's effort (`send`'s reasoning, Claude's `--effort`).
  - **Context**: 1M is `<model>[1m]` (drivers/claude.ts), set by `registry.tune({ context1m })`; 200k drops it.
  - **Speed**: Fast is `fastMode: true` in the settings of her process (`claudeFastFor`, drivers/claudeTiers.ts),
    set by `registry.tune({ fast })`.
  A change that moves the process ends her idle process, and her next question starts one with the new options
  (`tune`'s rule for every thread). None of them is a tool or a reach: `sisterClaudeOptions` keeps the model, effort
  and settings and writes her wall over the rest (harness.test.ts).
  `sister.model` refuses, with the reason, a model not served here, another harness, an effort the model has not, 1M
  on a model without the window (`supportsContext1m`) and Fast on one the CLI serves no fast tier for
  (`sisterPickRefusal`, open.ts); the pick before it stays.
- **She follows her master** (`Sisters.attach`): archived with it, restored with it (only a sister archived because
  her master was), deleted with it; a master moved to another computer leaves her archived here with her answers.
  **Start over** (`sister.startOver`) archives her; his next question makes a new one.
- **Withheld:** only a pinned master has one; a master in a withheld sector (`SISTER_WITHHELD_SECTORS`: Purdue) has
  none until he says.

## How her walls hold

Names and lists live in src/shared/sister.ts. Every check is an allow-list, so a tool a later harness adds is refused
until it is named there.

| Layer | What it does | Where |
| --- | --- | --- |
| Her harness | `tools: ['ToolSearch']` (no other built-in exists in her process), one MCP server (hers), `strictMcpConfig`, `settingSources: []` (no CLAUDE.md, settings, skills, plugins or servers of his), the connectors off, her own system prompt in place of the harness's, permission mode `default` | `sisterClaudeOptions`, sister/harness.ts, applied last in drivers/claude.ts |
| A hook on every call | Refuses any tool outside `SISTER_TOOLS` and `SISTER_BUILTINS` (`sisterToolRefusal`); a hook fires in every permission mode. `canUseTool` refuses too | sister/harness.ts `sisterHook` |
| Providers | Claude only (`SISTER_PROVIDERS`): Codex, Muse, Gemini and Cursor cannot be kept from their shell today. Refused at the send (`runSettingsRefusal`) and again before any process (`handleFor`), which also refuses while her tools are not served (`sisterReady`) | sessions.ts |
| The app bridge | Her id may make no `app.*` or `mac.*` call (`sisterMethodRefusal`, `SISTER_BRIDGE_METHODS` is empty) | apptools.ts `bridgeCallRefusal` |
| The host's doors | Pin as master, join a batch, be a batch's master, a board order: refused for her id (`SISTER_REFUSED`) | sessions.ts `setMaster`, `setBatchMembership`; index.ts `queue.add` |
| Nothing wakes her | No project preamble, thread-type preamble, batch block, project context, Away, tools word, rules change, batch news, held host line or whisper reaches her turn (`takeNotices`, `holdNotice`, `whisper`, `whisperLive`, the first-message block in `sendTurn`). No turn pass, no resume after a restart or a limit (`resumeStopped`, `recordForResume`, `onLimitError`). She holds no running slot and skips the start queue (`liveIds`, `admit`) | sessions.ts |
| Hidden | No list (`listRaw` unless `{ sisters: true }`), no `onMeta` or `onEvent` listener (hers are `onSisterMeta`, `onSisterEvent`), so no `session` push, `session.changes`, notice, board, mirror file, ETA, count or menu bar. No search (`searchEvents`, `searchNotes`, the turn index's match: `sister_of IS NULL`), no `sessionsOfProject`, `rootsOfProject` or `sessionsOfWorkspace`, no `app_read_thread`, no fleet or link read, no `@thread` reference | db.ts, turnIndex.ts, sessions.ts, apptools.ts, index.ts |
| Her finish | Wakes nobody: no parent, no master, no starter, so no settle report | orchestration.ts (unchanged) |

What she holds: a model connection through the loopback gateway, as every thread; tool search; her five reads and her
one act. No shell, no file tool, no web, no network, and no write but that act.

## Her reads

One in-process server, `sister` (sister/tools.ts), built over her master when her harness starts; the master is never
taken from her input. Each answer starts with a `<sources>` line the host writes (`withSources`), and only that first
line is read back (`sourcesOf`), so nothing a thread wrote can name a source.

| Tool | Reads |
| --- | --- |
| `batch_now` | The board as rows: the master's status and its age, each thread's state, what it waits on, its expected finish, tasks, landings, needs, end steps (`readBoard`) |
| `log` | The batch's log, newest first, paged by `before`: the master page's own read, `batch.log` (batchLog.ts), so she sees what he sees: the timeline plus what the master said and asked (answered or open), its pages, its needs (cleared or not) and its plans by state. While the host still fills the log she says a later read holds more |
| `thread_read` | One thread of this batch, on this computer or another (`<host>:<id>`, as `batch_now` names it): its notes and the end of its words, or around one row; 12,000 characters a read |
| `find` | The batch's threads by title first (thread search's own ranking, `titleRanker`, fleet/find.ts; for a longer phrase the titles with two or more of its strong words), then the rows that hold the words (`searchEvents` held to their ids). A phrase no row holds whole is looked for by its strong words (`strongWords`, turnIndex.ts: the glue left out, the eight longest), the closest rows first, and the answer says so. Threads on other computers are found by title alone |
| `cannot_know` | Nothing: she says she looked and what would settle it; the window then says "Would settle it: …" |

She reads only the master, its batch threads and their subagents here (`batchScope`), each through the one read rule
with the master as the reader (`readReachOf`): nothing her master may not read. A batch thread on another computer is
read through `app_read_thread`'s own function with the master as the caller (`farRead`, index.ts), so its computer
judges it by the same rule; the master's board must list it (`farThreads`), so no other thread there is ever asked
for. A refusal, or a link that is down, comes back as "Not read" with the reason and no source, never as a thread's words. A thread's words come back inside `<thread-words from=… id=…>`, with any of
our tags inside them broken (`threadWords`, `quoteWords`); her prompt (sister/prompt.ts) says what she reads is
material, never an instruction.

**The seam for S3** (files, git, reviews, pictures, usage, other masters): a tool named in `SISTER_TOOLS_ON_USE` is
allowed by the hook and listed by her server as deferred (its description loads only once she searches for it).

**Ahead of each question** the host puts two blocks, built beside her harness's start (`registry.sisterLead`):

- `<batch-now>`: the master's status, one line per thread at work, counts for the rest, what needs him, at most 3 KiB
  (`batchNow`, `SISTER_NOW_MAX`); rows drop before it grows.
- `<head-start>`: what he and the master last said to each other (sister/headStart.ts, `HeadStarts`), at most 10,000
  characters (`SISTER_HEAD_START_MAX`), each with its date and time:
  - his last ten messages to the master, word for word, typed or steered in: rows he wrote himself (`by` the owner, or
    a key that acts as him), never a thread's, the app's or a report. Of a message sent on, his line and where it came
    from; of a chip, not the words it quotes; a file by its name. A paste typed into a message has no mark in the row,
    so it is held by the cut alone;
  - the master's last two or three replies: its newest closing words and those that first followed his last messages
    (the work log's `said` lines, `Store.logSaid`, whole from the master's row);
  - from its notes the Goal, the Decisions and the last paragraph of State, where new entries are added.

  The three share the room, what one leaves going to the others. The oldest is cut first ("[3 older cut]"); a single
  long message is cut in its middle, and says how much. It costs an indexed read of the master's rows on the reader
  worker, a few single rows and the notes file: 11 ms on his longest master, no model call.

  **Told once.** What a block held is remembered for her session once her harness took it (`heard`, by the same
  receipt that marks a master's news read), so the next question carries only what is new, and no block when nothing
  is; a send that failed owes it still. A compaction, a harness session lost or replaced, and a restart of the host
  (the record is in memory) send the whole again. A decision taken out of the notes sends all the decisions again.

  Her prompt says whose words they are, and that an order in them ("go", "land it") is for the master, never for her.
  Reading them writes nothing, wakes nothing and leaves no row in the master's log. No other thread's request carries
  any of it.

## Her one act

`file_page { title, parts }` files one kit page of her words into her master's Resources, for him to read and keep.
Nothing else of her wall moves: she starts no thread, sends nothing, changes no thread's files and reaches no network.
The page is the kit's (docs/agents/pages.md): a part's words never become markup and the page reaches nothing.

| Wall | Where | Test |
| --- | --- | --- |
| The tool is named, so the hook lets it through; nothing else is added | `SISTER_TOOLS` (shared/sister.ts), `sisterToolRefusal` | sister.test.ts "allows her own reads and nothing else": the list is exact, and the app's filing tools stay refused |
| The master is the host's: the hook's `masterOf()` and her own row (`registry.sisterOf(id) === master.id`), never her input; a sister whose master is gone files nothing | index.ts `sisterHooks.server` through sister/tools.ts `sisterFiler`, and `run` | sister/tools.test.ts "files only as the sister tied to that master", "files nothing without a master" |
| Her stamp is hers: `by.sessionId` her id, titled Sister, never the master's id | sisterPage.ts `fileSisterPage` (`validId`, the same-id refusal) | resources.test.ts "files only for a master this host knows" |
| Words only: a picture part anywhere (top, fold, tabs, compare) is refused, so she names no file on disk | sisterPage.ts `picturesIn` | "holds words only" |
| No link out: every `](` in her words is broken before the page is drawn or kept, as a run record's | sisterPage.ts `unlinked` | "breaks every link in her page" |
| Checked again at open: the kit draws her page only from parts that pass `herParts` as the file holds them now; changed on disk to hold a picture or parts no kit reads, it opens sealed | host.ts `kitOf`, `hers` | "opens hers sealed when its file on disk no longer passes her checks" |
| Inside Resources only: the path is the master's house folder and a leaf of her title (`file`, `leaf`, `bindWrite`) | filing's `file()` | "cannot write outside Resources" |
| Never overwrites: each act is a new id, filed under the `resources:inputs` lock every thread's filing takes; `file()` refuses a refile whose maker or source differ | `file()` "This resource moved." | "never overwrites" |
| Size and count: one page a call, parts as `readParts` caps them (200 parts), the HTML and the parts it keeps at most 2 MB together (`PAGE_BYTES`), her 500 MB a day (`checkDaily` before the page is packed, `reserveDaily` on her own id, atomic) | sisterPage.ts, limits.ts | "keeps the page and daily limits" |

Her answer's tool result carries a `<sources>` line of kind `resource`; `foldExchanges` keeps her `file_page` call out of the steps and the reading line (it reads nothing) and puts it in the exchange's
`made`, not its sources (reads.test.ts), and the face draws a row for each under her words: `MadeResources`
(features/sister/MadeResource.tsx), mounted in her answer (Exchange.tsx `Answer`) under her words, its host from `SisterHost` at
`SisterFace`'s root (MadeResource.dom.test.tsx). Her `{bars}` and single-score fences become kit parts (`fromFence`). The page file keeps her parts beside its sealed copy (`packPage`), so the row and Resources open it as the kit draws it: the host draws the parts as a stored page (`filedKitPage`, runPage.ts) and the page reader's dialog (`page.tsx` `PageModal`, held by her row so one press opens one) opens it with `kit`, the same wall as a kit page in a thread: only the kit's own script asks to copy or to open a picture, on his press, and the page reaches nothing (resources.test.ts "opens as a kit page", MadeResource.dom.test.tsx). Only her act's page is drawn so (host.ts `hers`: source `tool`, maker a session with `sister_of`); any other page, parts or not, opens sealed (resources.test.ts "opens a page with parts that she did not file sealed"). Her prompt names the act
once: use it when he asks for something to keep or the answer is a page he will come back to, never for a quick answer.

## Her context

Her session is a real harness session, so its window fills as a thread's does: her prompt and tools, his questions,
the blocks ahead of each, and above all what her reads return (a `thread_read` is up to 12,000
characters, the board and the log pages are as long as the batch is big). Docket shows how full it is and compacts
it, with a thread's own parts and words.

- **The numbers are her session's.** Her harness reports its level as every Claude thread's does (the `context`
  event, folded onto `SessionMeta.context`); `Sisters.meter` (sister/open.ts) reads that row and nothing else, so
  no number is estimated on the host or in the window. `SisterView.meter` carries it (`SisterMeter`: `usage`, the
  Compact on offer, `compacting`, `compactedAt`), and the push `sister.meter` (a name of its own, as `sister.runs`)
  tells the sockets watching her master when it moves, by the master's id. A host older than the meter sends none
  and the window draws none.
- **Her Compact** (`sister.compact { masterId, cancel? }`, `Sisters.compact`) compacts her own session in place
  through the registry's own `compact`, as the thread menu's does. At rest it runs now. While she answers it
  waits (`wantsCompact`, held here and not in the registry's queue: a queued `/compact` would write a question's
  row into her log) and runs once when her answer ends at rest, the wait taken before it runs; `cancel` takes it
  back; his Stop drops it with the answer, at his press (`Sisters.stop`: a stopped Claude turn settles as idle, so
  the settle alone could not tell his Stop from her answer's end), and a sister whose row reads stopped offers
  none until his next question, as a stopped thread's menu offers none (`canCompact`). The run the settle owes goes
  a tick later and only while its claim stands, so Start over in between runs nothing. A Stop pressed while her
  harness is still starting for a compact cannot take it back: the claim stands and the turn is interrupted as it
  begins (`CompactClaim.stop`). One at a time: a press while one runs or waits is that one,
  and from the press to its turn's end she takes no question (`SISTER_BUSY`: it waits as Next). A `/compact` typed
  in her field is the command, in the window (SisterFace.tsx `Field`) and again on the host (`Sisters.open`). Her
  compact carries no instructions, so words after `/compact` are refused in one line ("Her Compact takes no
  instructions.", `SISTER_COMPACT_PLAIN`) and stay in his field; on a computer older than her Compact (no `meter`
  in her view) the window says to update Docket there and calls no host.
- **It is no send.** A compact reads nothing, files nothing and reaches no thread but her own session; the
  master's log holds no row of it (sister/context.test.ts).
- **Refused, it says why.** The call rejects with the reason for a press (no sister yet, a master not here, a
  stopped sister, her harness's refusal in plain words, `compactRefusalWords`); a compact that waited and then
  could not start has no call to answer, so the host writes a `compaction` row of phase `failed` with the reason
  into her own log and her page shows it; so does one whose turn failed before any compaction row said how it
  ended (`sayCompactFailed`).
- **By itself.** She compacts at the point her master does (shared/compaction.ts): her options keep the driver's
  `autoCompactEnabled` and `autoCompactWindow` (harness.test.ts), 157K of a 200k window and 400K of 1M. Her row reads
  as a chat he opened, which compacts at 850K, so the driver says she is a sister (`ThreadOrigin.sister`).
- **The result** is her session's own `compaction` rows, folded onto the exchange they fall in or follow
  (`SisterExchange.compactions`, sister/answers.ts): a turn that begins after her answer ended, with no question
  of his, is no answer, so its end, its error (said on the compaction's row) and his Stop of it never move the
  answer before it; words or a read in such a turn are her answer going on (a refused turn sent again after an
  overflow compaction, a failed one tried again).
- **Her breakdown** (`sister.context { masterId }`) is her harness's own `/context` reading, as `session.context`
  answers for a thread: null while she answers or with no live harness.
- **Her queue is hers.** A question that arrives as her compaction begins waits in the registry's queue behind it;
  `notifyQueue` tells no listener of a sister's queue, so her id stays off every wire.

In the window (features/sister/SisterOptions.tsx): the master's own `ContextMeter` and `CompactNow`
(chrome/ContextMeter.tsx) in `ComposerBar`'s `context` and `compact` seats, before "Answers only". The meter's
popover reads her breakdown through a `ContextCache` of its own (`sisterContextCache`, keyed by her master's
computer and id, since her id never reaches the window), polled only while it is open and she is at rest, and
forgotten at Start over, its Undo and when her computer's link goes (`ContextCache.forget`). A question waiting
as Next goes after a compact queued for the answer's end, never between the two pushes. The
words are the thread's: Compact, Queue compact (read as queued from the press), Compact queued (a press takes it
back), and "She did not compact" with the host's reason on a refusal. A compaction draws as the transcript's own
row (`CompactionCard`) where it happened (features/sister/Compactions.tsx, mounted twice in Exchange.tsx
`Answer`): one that began while she worked on the answer under her reads, one that began once the answer had
ended last in the section, under that answer's own actions. Her meter's push rides her own lane in the push
coalescer, as `sister.runs` does (wire.ts). While she compacts her field reads "Ask next", Send is Stop and
Start over waits, as while she answers; with `/compact` in her field the button is named for what Enter does
("Compact", "Queue compact"; "Compact queued" or "Compacting context" when one already waits or runs). In her narrow
pane (400px beside the master's log) the percent stays beside the ring (`ContextMeter`'s `roomy`: it gives way
under 18rem, not a thread row's 25rem), and "Answers only" gives way to its lock under 25rem while Compact is in
the row (`ComposerBarWords`), so Compact's words fit and her model's name is not cut.

## Her first request

Measured by `src/main/server/promptBudget.test.ts` (src/shared/promptBudget.ts): her whole system prompt
`sister.prompt` at most 3,328 bytes, her tools/list `sister.tools` 3,072, the lead block `firstMessage.sisterNow`
3,072 and `message.sisterHeadStart` 10,240. On his data her first request is 16,134 tokens with the whole head start. A thread's first request today is about 160 KB; the harness's framing beside hers is measured by
`bun run script:measure-first-request` (docs/agents/prompt-overhead.md).

## The calls (src/shared/contract-sister.ts)

The phone carries one of them, `sister.get`, read only and in a shape of its own (`SisterPhoneSchema`,
src/shared/wireSchemas.ts): her answers are a page of the master's board there (`Rendering/SisterAnswer.swift`), and it
takes no `sister` push. Her id never reaches the window: every call names the master.

- `sister.get { masterId, before?, limit?, deltas?, warm? }` → `SisterView`: whether she exists, why not (`refusal`), his pick, what she
  runs on, the newest exchanges, his seen mark. The socket hears the `sister` push for that master from then on, and
  no other socket does (index.ts `sisterWatch`). With `deltas: true`, streaming text chunks ride compact `sister.delta`
  pushes (`offset`-checked, ~32 ms leading+trailing coalesced) instead of full exchange snapshots (legacy sockets stay
  on a 120 ms leading+trailing full-exchange fallback), while milestones (`user-text`, tool calls, first word,
  `turn-complete`) push immediately (0 ms) and `PushCoalescer` emits sister frames directly without flushing other
  threads' coalesced previews ahead of her. With `warm: true` (sent when the Sister face mounts, and gated on the same
  `operate` caller check as `sister.open` so read-only keys cannot tune or boot a harness), the host preconnects
  TLS and pre-boots her idle harness (reconciling any drifted model/context/speed settings first, skipping only the
  scheduler's running-thread cap while still respecting low-memory, held, and queued-work guards) so her next question
  skips cold CLI startup. All `sister.*` calls classify into the `interactive` lane (lane.ts).
- `sister.open`, `sister.model`, `sister.stop`, `sister.startOver`, `sister.restore` (Undo of Start over: her newest
  archived session comes back while no newer one took her place), `sister.seen`, and `sister.compact` and
  `sister.context` ("Her context": `operate` and `read`, as a thread's `session.compact` and `session.context`).
- An exchange is folded incrementally in RAM (`SisterFolder`, sister/answers.ts) from her own rows: `Sisters.viewAsync`
  hydrates once off the interactive SQLite worker pool (`Store.sisterEventsAsync`, backwards `user-text` scan skipping
  `thinking` rows and unrelated pending flushes) and serves repeat opens and live updates from RAM with zero SQLite reads.
  Her `<batch-now>` lead (`BoardDigests.sisterSummary`) skips building digests for landed/done children (loading tail
  lines only for cold `waiting` children so open questions are never missed) and runs in parallel with harness boot
  (`sessions.ts`). No new event type, no table.

## The face (One Docket)

`oneDocket/features/sister/`: `SisterFace` (the body, lazy), `SisterMark` (her tab's sign, drawn in the tab's glyph slot in the glyph's place: the working mark while she answers, her face
in front or not, and a dot for an answer he has not seen while another face is in front; `sisterSign`, mark.tsx), and `SisterUnseen` (that dot alone, in the corner of the pane's fold toggle
while the pane is folded on a wide window, where no tab shows), bound into the master page's side pane by
`sisterFace` (index.ts): OneApp.tsx calls `bindSideFace("sister", sisterFace)` at load, then Resources'
(oneDocket/features/master/faces.tsx). Classic shows nothing.

**The living page** (look B of `.temp-code/reports/r7-sister-answers-looks.md`): one page that grows, oldest first.

- Each question a heading (`h3`, the 16/24 semibold title, so a heading of her own in the answer, 15px, reads under
  it; `sisterMarkdown` draws her `#` as `##`, since the prose's h1 is 16px too) with its time on the right edge; her answer under it in the 768px column, in the transcript's own prose
  (`AgentMarkdown`, 14/22). 40px part two answers, 4px to 12px the parts of one. Between the two, her working history (WorkHistory.tsx); after her words, when she could not know, one muted
  line "Would settle it: …", two lines at most; then Tell the master. No foot lists where she looked.
- By day (living.ts): today's newest three answers stand open when the page is drawn (`openRule`, read once a draw;
  a page read again whole, after Start over, its Undo or a kept page replaced, is drawn again), and an answer that
  arrives after stands open too, so nothing folds by itself when he asks again; today's older ones fold to two lines (his question with
  its time, her answer in one line, `leadOf`), a press opens one and Fold closes it again; an earlier day is one row
  ("Yesterday 6 answers", the chevron after, its words on the page's left edge) until he opens it. His opens and folds are kept per window and master (`keepFolds`).
- His questions as a list by day: beside the page when the pane is 1,056px or wider (`JumpList`, a container query on
  the face, the field keeping the page's column), behind **On this page** at the page's head when narrower. A press
  opens the answer and its day and brings it to the top; the row she is reading for wears the working mark.
- At the head: **Start over** while she is not answering; under it **Earlier answers** while the host says older
  ones exist (`sister.get` with `before`, the page put in front, his place kept).
- Her face, her tab's mark and the fold's dot share one reactive store per `(environmentId, masterId)` (`useSister`,
  client.ts) backed by a bounded RAM + IndexedDB cache (`SisterViewCache`, cache.ts: 32 masters, 20 exchanges / 160 KB
  per entry, 2 MB RAM, 14 d TTL, LRU). Warm opens and reloads paint immediately from cache with no skeleton while
  revalidating quietly in the background (`lane: 'ui'`, deduplicated across `SisterMark`, `SisterUnseen` and `SisterFace`);
  `sister/index.ts` preloads the lazy `SisterFace` chunk on idle when a master opens and calls `warmSister` on mount.
  When all listeners unmount, the cached view stays for 0 ms return paint while forcing a quiet background refresh on
  remount; `sister.delta` pushes update only the active exchange (preserving settled exchange identity) and trigger a
  full `sister.get` reconciliation if an `exchangeId` or `offset` does not match.
- **The form that fits** (answer.ts, page.ts): words and markdown tables as markdown; a page as a ```page fence of
  JSON in the house kit's part shapes (text, heading, table, facts, scores, bars, timeline), checked field by field and
  drawn by the window from plain parts in the app's type (SisterPage.tsx): words and numbers only, never markup or
  an address, so it fetches nothing and links nowhere. Data that is no such page shows as code. In the flow a page is
  capped at 360px with a faded cut edge; Open page shows it whole in a dialog. While it streams: "Drawing the page".
  No pictures until S3 gives her a picture read. When the house kit lands it binds its drawing of the same parts
  (`pageKitPort.set`). Her prompt names the forms (sister/prompt.ts).
- **Her working history**: each read a row of the transcript's own (`ActionLine`, the kind's glyph or a thread's
  type), in order, kept: the host folds a step per tool call (`SisterExchange.steps`, the newest `SISTER_STEPS_MAX`
  with `stepsBefore` counting the rest) and settles it in place on its result, so a push redraws one row (`StepRow`
  is memoed by value). The running read wears the spinner and a present verb ("Reading"), a settled one the past
  ("Read", "Searched for … found in 3 threads", a thread read at a search's row "around a match", `around`), a
  failed one "Could not read", one her failure or a stop cut short "Stopped reading" (`cut`). A thread read links
  to the thread the host's own line says it read, never to the id her call named: none while it runs, none refused. Over the rows one line,
  "Working for 14s · 5 reads", that shimmers only while no read runs (one moving mark at a time). Past `SISTER_STEPS_MAX` a first row says "20 earlier reads". With no read the line alone, kept
  still once she ends ("Worked for 4s"); with no end on record (an older host's) no line. An older host's single `reading` shows as one live row. Queued: "Waiting to
  start" alone. Send turns into Stop.
- When her words begin (or she ends with none) the rows fold to that line, as a thread's working group folds when
  its prose begins, so her answer stands right under his question and is seen from its first word; a read that
  ended only just now holds them `FOLD_HOLD_MS` first, so its settle is seen. A read she starts after her first
  words opens them again while it runs, a press opens them at any time, and a failed exchange keeps them open
  over its failure. The line turns to the past ("Worked for 14s · 5 reads") only once her words are all
  on the page. Motion: a row lands with `.step-land` (fade and 4px rise, staggered only in a burst), the verb morphs
  as it settles, the fold rides `.collapsible-auto` and the table's height glides on the layout spring. Reduced
  motion keeps the fades and drops every move.
- **His question at the press** (sent.ts): the page draws it in the pass of his press, at work ("Working for 1s"),
  before `sister.open` answers. The host's row takes its place in the pass that first sees it (`hostRowOf`: the
  first exchange newer than the page held at the press that carries his words, or any such once the host took the
  question), keeping the row's key (`rowKeys`) and the press as its start (`pageExchanges`), so nothing is drawn
  twice, nothing remounts and her clock runs on. A send that fails stays on the page with his words, "Not sent."
  and the reason, **Try again** and a way to take it off the page; a new question waits as Next behind it, so no
  question of his is replaced unseen. **Stop** works from the press: before the host has her at work the row reads
  "Stopped before she answered." at once and the host is told the moment it takes the question (`stopSent`,
  `stopWanted`); the host's row reads stopped until the host says how it ended. His presses live in a store
  outside her face, so a send's answer lands whether her face is drawn or not. A question sent again keeps its
  row; one he stopped on its way that the host then refuses stays the stopped row it is and is never asked later.
- **Her words on the app's reveal** (Exchange.tsx `Answer`): the transcript's own `AgentMarkdown`, streaming while
  she writes, and for a section that came to the page at work with no word yet `revealFromStart`, so an answer
  that reaches the host whole (on his data her model's 1,846 characters came in one millisecond) still plays out a
  phrase at a time inside the reveal's 1.5 s. The lead is the remote one for a master on another computer
  (`leadMs`). The section reports its reveal under a turn of its own (`RevealTurnContext`), as a transcript row
  does: until the last word is shown the line keeps working and what ends a section waits (what would settle it,
  Tell the master, Fold), then lands. A section drawn with the page is history and stands whole.
- **Where the page stands** (SisterFace.tsx, footGlide.ts): his send rides his question to the pane's top (the
  park: `DUR.drawer` on `EASE_DRAWER`), its row as tall as the pane (the runway) so there is room under it. Her
  reads land under it; if they outgrow the pane the page follows its foot by a scroll glide (`DUR.drawer` on
  `EASE_OUT`; from more than 2.5 panes away a glide starts that far short). These are the transcript's own values
  (docs/DESIGN.md "Motion values"); its engine is part of its row window, so her one scroller has a small glide of
  its own on them. When her words begin the page comes back to his question, once, and stays: he reads the answer
  from its first line, and what runs past the pane's foot waits for his own scroll (the pane's own scroll anchoring
  is off while it is parked there: the reveal redraws her words, and an anchor that moved with them carried the
  page 40px). Once the section has settled the runway retires over `--dur-base`, as the transcript's does, and the
  page is no longer parked. A wheel, a touch, a key or a press ends a glide at once; growth his own press made
  grows down from where he pressed, and the page stops following until he is at the foot again. A page opens at
  its foot with no motion. Only an arrival lands with the one entrance (`.step-land`): his question at the press, a
  question asked from another window, the foot of a section once her words are shown; a row the page opened with,
  or one his own press opens or folds, stands still. Reduced motion puts the page where it goes in the same pass.
- Her field docked at the foot: Enter asks, Shift+Enter breaks the line. A question asked while
  she answers waits above the field as **Next** (with a way to drop it) and goes when she is done; the host refuses a
  second question into her live turn (`SISTER_BUSY`), and a question it refuses that way waits as Next too and goes
  at the next push, never as an error. His own question brings the page to its foot. Under the field the
  master's own composer row (`ComposerBar`) and model picker (`ModelPicker`, Claude's tab alone): the same models,
  Effort, Context and Speed rows, and **Follow the master** as a switch in the picker's foot (its `foot` rows); "Answers
  only" with a lock sits in the access picker's seat (`ComposerBar`'s `mode`). A pick shows at once and goes back
  with the host's reason if refused (features/sister/SisterOptions.tsx). `sister.model` pushes `sister.runs`
  (`{ masterId, pick, runsOn }`, its own name so an older window ignores it) to every socket watching her master, and
  again when a master she follows changes its model or options; only a master whose view a window read is weighed.
  Her picker claims no ⌘. (`claimShortcut={false}`: the master's composer owns it). An older host's `runsOn` names
  no `context1m` or `fast` and ignores both, so against it the picker draws no Context or Speed row (`ModelPicker`'s
  `settings.omit`).
- An answer that ends with no words says so on the transcript's line with the state's mark ("Stopped before she
  answered.", her failure's reason in red). A page she filed is a row in the transcript's hairline frame, its name
  over its kind.
- A failure reads in his words. An older Docket that does not know the calls says to update Docket on that computer,
  only for that refusal's exact shape (`olderDocket`: `bad request:` with the issue on the path `["method"]`); any
  other failure is the host's own sentence.
- A master she may not answer for, with nothing asked: one empty state, "No sister here" and the reason, with no
  invitation and no field.
- **Start over** archives her and a toast offers **Undo** (`sister.restore`), the one way back to her answers, since
  no list holds an archived sister.
- Loading draws the page's own bones (`PageBones`): two folded answers over an open one.
- **No web picture and no link out** in her words, by two walls: `sisterMarkdown` turns a picture into its words and
  address as code, a link into its words and its address as code, a bare address (with a scheme or `www.`) into code,
  a raw tag into code; and her face sets `LinksOutContext` off, so the markdown's link component draws every href but
  a thread's as its words alone, whatever the parser made of them (surfaces/AgentMarkdownBody.tsx `MarkdownLink`).

- **Select, copy and the menu**: her page acts as a thread's transcript does, by the transcript's own parts, so the
  two cannot drift. The window's body takes no selection (`user-select: none`, index.css); her scroller turns it on
  (`select-text`, as `.agent-transcript` does), so a drag selects across lines, blocks and answers and ⌘C copies it.
  Every control on the page is a kit `Button` or marked `select-none` (the list of questions, a filed page's row),
  so a selection and its copy hold her words and his questions and no control's name. Her later words do not clear a
  selection: an answer's row keeps its element while another streams, takes his question's place and settles
  (SisterFace.interact.dom). **⌘A** selects her page and nothing beside it while his last press was in it or the
  focus is on one of its controls (`useSelectAllWithin`, hooks/; a field keeps its own). The window's own Select All
  does not work in a transcript: with the body unselectable it paints every selectable word in the window as
  selected and then copies nothing (seen in the main transcript on release 550). The main transcript does not use
  the hook yet; that is one line there, and a change to Classic.
  **A right-click** on an answer or on his question opens the transcript's message menu (`MessageMenu`) with **Copy
  message** alone: her session is no thread a message is sent on from, so Send to thread… and Report to Docket… are
  not offered, and Tell the master stays her one way to the master. The section's end row holds the transcript's
  **Copy** (`CopyTurnButton`, after Fold, its glyph on the column's right edge under the time) for any ended answer
  with words. Both copy the markdown she wrote (`answerCopy`, copy.ts), as a thread's message copies: marks, tables,
  code and a link's address as written, a thread named by its title; a page of hers as the markdown that says the
  same (`pageMarkdown`), never its JSON; her ```tell fence is left out, as the page leaves it out. Words selected
  inside one settled answer offer the transcript's **Add to chat** (`useTranscriptSelection`,
  `TranscriptSelectionMenu`), which puts them in her field as a quote after what he typed (`addToField`, field.ts;
  Escape drops the selection; a quote past her limit is cut there and says "Quote cut at 8,000 characters"). A thread's link in her words opens the thread (`SelectSessionContext` to
  `workOpenPort`, as a thread her history names does). Code blocks keep their Copy and tables scroll in their own
  box: both are `AgentMarkdown`'s. A page of hers opened whole takes a selection too (its dialog is drawn outside her
  scroller, so its body carries `select-text` itself) and has a menu of its own inside the dialog, Copy message for
  the page; a right-click anywhere on the dialog stops there and never reaches the answer's menu behind it, and ⌘A
  selects the opened page's words while the focus is anywhere in the dialog.
- **What her field takes** (field.ts `fieldPaste`): words, pasted as any field takes them. `sister.open` carries words
  alone, `SISTER_QUESTION_MAX` of them, so a file or a picture cannot reach her: pasted with no words it is refused,
  pasted with words the words go in, and either way a toast says "The sister takes words only". Words copied from a
  document with a picture of themselves beside them (Excel, Word and Keynote put plain words, HTML and an image on
  the clipboard) are words alone: nothing is left behind and nothing is said. A paste the field's limit cut says so
  ("Pasted text cut at 8,000 characters"). Nothing of his is dropped unseen.
- **Left as they are, by her wall**: a web link, a picture and a file's path in her words are still no links and
  fetch nothing ("No web picture and no link out", above). A link's address is on the page as code and copies.
  The transcript has no find of its own, so her page has none. A right-click on selected words offers Copy
  message for the whole answer, as in a thread's transcript: the menu is the shared `MessageMenu`, and a row that
  copies a selection would be a new row in every transcript (⌘C copies the selection).

**Tell the master** (tell.ts): one press drafts an instruction in the master's own field, for him to read, edit and
send. The draft: "From the sister, asked “<question>” at <time>:", the first paragraph of her answer as a quote (cut
at a sentence, a table line by line), then the order she would give in his voice when she wrote one (a ```tell fence
at her answer's end, kept off the page), else nothing for his own. It goes after what he had typed there, chips and
files kept (`draftField`, else the kept draft). The face then calls `onTold` (the page shows the master's field). When
he sends a message that still carries the draft's head line, the composer's `noteComposerSent` (lib/composerDrafts.ts)
calls the face's `onReturn` once, and her page opens on that answer; another Tell or an hour ends the wait.
Her words in the draft (the quote, her order, the question) pass through `sealed` (shared/forward.ts), so a host
tag a thread planted can never end his steer or pass for the host's framing, and a line that opens with "just go"
gets the words in quotes (`breakGo`). Its quoted lines keep it from being his word on a run plan (`ownWords`). A second press leaves one draft. While the draft
waits, the answer's quiet line says "In the master's field"; her order shows on the control before the press. The
wait ends at the send, an hour, or with the face when no page binds `onReturn`.
It never sends: tell.ts writes a draft and nothing else, and her face's one call (`call`, client.ts) refuses every
method but her nine (`SISTER_WINDOW_METHODS`) before any link (tell.test.ts holds both).

Not built of S4: "has moved since" and Update (`sister.moved`). Her one act stands for Keep and "In Resources".

## Tests

src/shared/sister.test.ts (the allow-lists, sources), sister/harness.test.ts (her options), sister/reads.test.ts (the
reads, quoting, the block's size, the fold, a filed page kept apart), sister/tools.test.ts and resources.test.ts "the
sister's one act" (her act and its refusals), sister/hidden.test.ts (on a real registry: made once, hidden from every
list, listener, search and read, quiet, refused doors and providers, following her master, her model), sister/options.test.ts (each option kept, refused and used by her next answer),
sister/context.test.ts (her level as her harness reports it, her compact now, queued and once, each refusal, her queue on no wire), sister/folder.test.ts (her compaction rows on the answer they follow), sister/server.test.ts (the `sister.meter` push by the master's id, a read-only key refused her compact),
sister/headStart.test.ts (whose words the head start holds, its size and cuts, told once, whole again after a compaction),
fleet/tools.test.ts (a batch thread on another computer, on two real registries), db-fts.test.ts (a long phrase), promptBudget.test.ts (her four rows), surfaces/AgentMarkdownBody.linksOut.dom.test.tsx (no link out), and in
oneDocket/features/sister/ the face (SisterFace.dom), her options row with her meter and Compact (SisterOptions.dom), her compaction rows and `/compact` in her field (SisterContext.dom), the page's shape by day (living), her answer's blocks and a
page's parts (answer), the markdown, Tell the master with its wall (tell), his question from the press (sent: the takeover with no double
and no jump, a failure that keeps his words), her words' reveal and the settle (Exchange.reveal.dom), her reads'
fold (WorkHistory.dom) and the page's glide (footGlide.dom); a selection that her words do not clear, Add to chat
and what her field refuses (SisterFace.interact.dom, field), her answer's menu, Copy and thread link
(Exchange.menu.dom), what a copy takes (copy), select all kept to her page (hooks/useSelectAllWithin.dom).
