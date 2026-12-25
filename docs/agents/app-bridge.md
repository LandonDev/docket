# The app bridge: a thread's own tools, and only its own

`scripts/app-mcp-bridge.mjs` is the app's MCP server for every harness that
cannot take an in-process one: Codex (`mcp_servers.app` in the thread's
config), Muse (`session/start`'s `config.mcpServers.app`) and Antigravity.
Claude's app tools are in process and bound to the thread; this file is about
the bridge. All three now reach it over HTTP in the app's own process ("In
process", below); the script as a child is Codex's and Muse's fallback.
It is a stdio MCP server with no imports that connects back to the app's
loopback WebSocket and sends each tool call as an `app.*` method
(`METHOD_FOR`), a `mac.*` method (the Mac bridge's tools), `app.computer*`
or `app.work*`.

The host looks for the script beside its own `out/` at boot; without it
every Codex, Muse and Antigravity thread runs with no app tools, and
doctor.get's `appBridge` row says so (`appBridgeDoctor`). So the box's
release asset carries it (scripts/release-pack-out.sh, docs/box.md "The
asset"), and the deploy probe fails a host that started without it.

## Who a call is from

The loopback socket takes anyone on the machine, and every `app.*` method
answers as the thread its `sessionId` names. So a call proves which thread
it is from (since F1, 2026-11-19):

- **The token.** `bridgeMcpConfig(sessionId)` (src/main/server/apptools.ts)
  gives the bridge `TEMP_CODE_APP_TOKEN`: an HMAC of the thread's id under a
  key made at boot (`MacThreadTokens`, purpose `app-bridge`). The bridge will
  not start without it. Every request it sends carries `appToken`.
- **The check.** `bridgeCallRefusal` runs in index.ts for every `app.*`
  request, after the remote capability gate and before any handler: the
  token must be the named thread's own, or the answer is `forbidden: <method>
  needs the calling thread's own app token`. With no bridge set up, every
  `app.*` call is refused. No other method is touched.
- **The bridge's own thread last.** `callParams` puts `sessionId` and
  `appToken` after whatever a tool was given, so no argument can replace
  them.
- **No undeclared arguments.** `argumentRefusal`: a call to one of the
  bridge's own tools that names an argument its schema does not declare is
  refused with the list of what the tool takes, and nothing is sent. The
  computer and Work tools carry their arguments nested (`args`) and the app
  checks them against its own schemas.

- **The server tools** (`server_*`, docs/agents/servers.md) are listed from `app.serverTools`, once, when the thread
  was spawned with `TEMP_CODE_SERVERS=1`: a server was open to it then. One opened later
  puts the thread on a fresh harness, and so a fresh list, at its next turn (`serversCameTo`). `app.server {tool, args}` makes one call, held
  to the listed schema here and to the tool's own shape in the app, which also has the lengths left out of the list.

The `mac.*`, `app.computer*` and `app.work*` calls keep their own per-thread
tokens (`TEMP_CODE_MAC_TOKEN`, `TEMP_CODE_COMPUTER_TOKEN`,
`TEMP_CODE_WORK_TOKEN`) beside the app token; each is a different purpose in
the HMAC, so one never opens another.

The `provider` enum of `spawn_agent` and `app_start_thread` comes from the
app in `TEMP_CODE_PROVIDERS` (`offeredProviders()`, src/shared/catalog.ts), so
the bridge lists what Claude's own tools list, Antigravity only once its host
offers it; app-bridge.test.ts holds them equal. An older app that sets no list
gets a plain string field.

Before F1 the bridge sent `{ sessionId: SESSION, ...params }`: a tool
argument named `sessionId` replaced the thread's own, and any Codex or Muse
thread could list, read, start, message, wait on, answer and interrupt
another thread's agents, write its notes and decisions, merge as it and call
its add-ons. It cannot now.

`post_status` (lane S1) is on the bridge as on Claude: `app.postStatus
{ status }`, the same body (`appPostStatus`), its description and
parameter text a copy of src/shared/notes.ts that app-bridge.test.ts holds
equal; a narrowed Work thread keeps it beside `update_notes`
(work/narrowing.ts).

`batch_rules` takes flat fields as a tool and sends them under `rules`, as
`app.batchRules` takes them (`wireArgs`); before F1 the schema dropped them
and a Codex master could not set its rules.

## What a thread is listed

A [project thread](workspace-links.md#project-threads) carries both
`TEMP_CODE_SCOPE=marked` and a Work tool token while its job grants access.
It keeps `merge_branch`. Its start and spawn tools offer only Work providers.
The host checks the job again on each call, including calls from a bridge
that still lists a revoked tool. A diff reviewer gets no Work token or job key.

A thread in the job itself keeps `TEMP_CODE_SCOPE=work` after
`repo_open`. `merge_branch`, `review_request` and `review_read` come with a
repo opened to change, as a thread born in that repo has them, in the same
turn on every harness:

- **Claude Code** takes a changed list, so a write `repo_open` adds the
  three to its app server (`repoTools`, `withWorkTools`).
- **Codex, Muse and Antigravity** read a list once, at the program's
  start, so a thread offered `repo_open` is listed the three from the
  start (`listNow`; `TEMP_CODE_REVIEWS=repo` says this host runs reviews).
  With no repo open to change the app answers what to open first
  (`NO_REPO_OPEN`). A mail chat (`TEMP_CODE_NARROWED`) is listed none.
- `TEMP_CODE_REPO_OPEN=1` comes from the row, so a thread whose link he
  removed since still lists them.

The host checks the stored checkout at dispatch. Pass the ID returned by
`repo_open` as `merge_branch {repo}`. The host rejects read checkouts and
IDs outside the thread’s own list. Only the reviewer may report findings.

**One rule.** `withheld` says what a job's thread is not listed, and a call
to a code tool asks that same list (`notListed`): a listed tool is never
refused as "not a tool of a job's thread", and an unlisted one always is.
The app's own check of each call (`workBridgeRefusal`) and Claude Code's
list agree with it; work/apptools.test.ts holds the four together over each
kind of thread.

`listedTools` uses the flags that `bridgeMcpConfig` sets at spawn for the batch's tools (`BATCH_TOOLS`: `batch_rules`,
`batch_gate`, `deploy_watch`, `adopt_thread`, `archive_threads`, `restart_elsewhere`, `move_thread`) to a master
(`TEMP_CODE_MASTER`) and to a chat that may pin itself by starting a
thread (`TEMP_CODE_MAY_PIN`, sessions.ts `mayPinItself`: `chatPinsItself` and no unpin of his remembered), as Claude's `batchToolsFor`
lists them. A job's thread is listed none of `restart_elsewhere`, and `batch_gate`, `deploy_watch` and `move_thread` only
where he started it (`TEMP_CODE_WHOLE_MASTER`); `review_request` and `review_read` where the app offers them (`TEMP_CODE_REVIEWS`); `needs_you` and `plan_threads` to a master alone; `report_findings`
to a reviewer (`TEMP_CODE_REVIEWER`, the row's `agentType`); `pin_look` and
`build_look` to a prototype; `ask_user_question` to a harness with no question
tool of its own (`TEMP_CODE_ASK`, below); `app_linked_workspaces` with a link; the Mac's,
the add-ons' and the computer's tools with their tokens. A thread pinned or
unpinned later hears it in the conversation and gets the new list at its next
harness (sessions.ts `heardPin`, `pinMoved`). A spawn batch entry takes the
single spawn's fields without their descriptions (`SPAWN_ENTRY`).
`app_list_threads` takes `hosts: 'all'` and `query` as Claude's does (lane N2: his other computers' threads, and a
search, both inside the thread's fence; several-computers.md "Threads see the fleet"), sent on as `app.listThreads`.
promptBudget.test.ts measures every variant against `bridge.tools` (any
thread) and `bridge.tools.master` (a master or a chat that may pin), each
with and without the Mac's and the add-ons' tools; the table names the widest.

## ask_user_question (Gemini G)

A question card for a harness with no ask of its own. Claude has
AskUserQuestion, Codex and Muse `request_user_input`, each a card already;
agy's own `ask_question` prints its options and ends the turn with no card.
So `asksThroughBridge` (apptools.ts) is true for `antigravity` alone, and
`bridgeMcpConfig` sets `TEMP_CODE_ASK=1` for its threads: the bridge lists
`ask_user_question` (`ASK_TOOLS`), AskUserQuestion's shape (one to four
questions, each a `question`, a `header`, two to four `options` with `label`
and `description`, `multiSelect`).

- **The call.** `app.askUser {call, questions}`, `call` being the MCP id, with
  no client deadline. The app's `appAskUser` checks the questions
  (`askedQuestions`: a refusal in words, the header cut to 12 characters, an
  answer of his own always allowed) and asks through the registry's door,
  `SessionRegistry.askQuestions` (sessions.ts). The result is his answers in
  words (`askAnswerText`): "The user answered:" and a line per question.
- **The card is a driver's.** `askQuestions` emits `question-request` and
  `waiting` through the same path a driver's emit takes (`emitHeld`:
  `interceptAway`, then `markedAnswer`). So the card, Needs you, Away's and
  the ask-nothing rule's recommended pick, his message as the answer, a far
  master's ruling and a master's `check_agent`/`answer_agent` all work as for
  a Claude question. Every place that hands answers to a live question goes
  through `answerLive`: a question the door holds first, else the driver's
  `answer`.
- **agy's cut.** agy ends a call at 3 minutes ("agy's limit on a call"
  below), so a call waits `ASK_HOLD_MS` (100 s) at most, then
  answers `ASK_STILL_OPEN`: the card stays open and the model is told to call
  again with the same questions. A call whose questions match an open card in
  the same turn picks that card up, with no new row; answers that came between
  two calls are kept and returned at once.
- **Ending.** A cancelled call (`notifications/cancelled`, or the HTTP request
  closed before its answer, which the bridge turns into the same cancel) sends
  `app.askCancel {call}`: the call lets go and the card stays for the next call.
  The turn's end (a Stop) or the thread going ends the call with no answer and
  no row; the card closes with the turn as every card does.
- A narrowed Work thread is not given it, as a narrowed Claude thread has no
  AskUserQuestion (work/narrowing.ts).

**What the token does not stop:** the thread's own shell. A process on the
machine can still open the loopback socket and call the methods the
renderer calls (`session.send` and the rest); those take no token, as the
desktop's own window uses them. And a process running as the same user can
read another bridge's environment (`/proc/<pid>/environ` on Linux), token
included. The token closes the tool path, not the shell. A proof's token
seeds (`*_TOKEN_SEED`) are stripped from every harness child's environment
(`harnessEnv`, drivers/binaries.ts), so a seed set on an instance never
reaches an agent.

## agy's limit on a call

agy ends any MCP call at its own limit, and the model reads only "MCP tool call
to server … timed out after 3m0s: context deadline exceeded". The work went on
here and its answer went to a call nobody read: a landing or a review looked
lost, and the thread called again. So on an Antigravity thread every app tool
answers before the limit, and the outcome comes as a report
(`src/main/server/callHold.ts`, `callHoldMs`: null for every other provider,
which hold a call for as long as it takes).

- **Tools with a let-go of their own** answer at `CALL_HOLD_MS` (100 s; calls
  were seen cut at 2 minutes too). `merge_branch` says NOT LANDED YET and its
  `<merge-report>` follows; `review_request` says NOT REVIEWED YET and its
  `<review-report>` follows, to a master that asked for a child's review as
  well as to the child; `wait_for_agent` answers what has settled and which
  agents still run, and each of those wakes the thread with its
  `<subagent-report>`. A second landing or review call joins the first.
- **Every other tool** (`mac_run` in the foreground, a call that waits on a
  card, a Work, computer or add-on call) is held at the door, `heldBridge` in
  appMcpHttp.ts, at `DOOR_HOLD_MS` (108 s). It answers STILL RUNNING and the
  call goes on; its answer comes as a `<tool-report>` (`lateToolAnswer`), said to
  be a tool's answer and with the app's own tags defused. The same tool with the
  same arguments, called while it runs, joins it and starts nothing.
- **What outlives what.** A call let go of outlives the harness (an idle one is
  put down after a minute) and keeps the endpoint and its socket up until it
  ends. A call withdrawn while it is still waited on (a Stop) is never reported.
  A restart of the host loses a `<tool-report>`; a landing's is kept.
- `batch_gate` and `deploy_watch` answer at once on every provider. His own
  servers, relayed to the thread, are not held: agy still cuts those.

**Why not lift the limit.** `timeoutSeconds` on the session's server entry
changes nothing; the same field in the profile's `config/mcp_config.json` does
lift it. That file is one per Google account, read by every thread of the
account, and the entry carries the thread's own token: threads would read and
take each other's. Measured on agy 1.5.26 (2026-12-24,
`bun scripts/agy-live/slow-call.mjs`: the real agy, a stub model, no account): a
200 s call was cut at 180.1 s, with and without the entry's `timeoutSeconds:
600`; with it in the file the call was answered at 200 s; with `--door` it was
answered at 108.1 s and the tool's answer reached the model when the tool ended.

## HTTP mode

agy takes MCP servers over HTTP alone, so `TEMP_CODE_MCP_HTTP=1` makes the
same script serve MCP's Streamable HTTP instead of stdio: `POST /mcp` on
127.0.0.1, a port the system picks, printed once as `listening <port>`. A
request is one JSON-RPC message or a batch; the answer is JSON (an array for a
batch), 202 with no body when there is nothing to answer, no event stream.
As a child, one bridge serves one thread and exits when its stdin ends; the
app itself serves the same endpoint in process ("In process").

Before any tool runs, `httpRefusal` refuses:

- any `Origin` header (403): a page in a browser sends one, agy does not;
- a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` (403): a name
  rebound to loopback;
- an `Authorization` other than `Bearer <TEMP_CODE_APP_TOKEN>`, compared in
  constant time (401): no token, a wrong one or another thread's.

Then a path other than `/mcp` is 404, a verb other than POST 405, a body over
8 MiB 413, one that is not JSON 400. Calls it forwards carry its own thread
and token as on stdio, and `bridgeCallRefusal` judges them again. The token
travels in the header alone, never the URL, and the bridge prints neither.
`NOT_DEV_COMMAND` (src/shared/devServerRules.ts) names the script, so the port
sweep never forwards its port to another computer.

## In process

`src/main/server/appMcpHttp.ts` runs the script's own code (`bridgeFor`,
`serveMcp`, `httpRefusal`, imported from the .mjs) in the server: one HTTP
endpoint on 127.0.0.1 for every Antigravity, Codex and Muse thread, and one
loopback WebSocket to the app for all their calls. A child cost each thread
60–67 MB RSS (27–30 MB PSS) and 0.7–0.85 s at start; the endpoint costs
neither, and answers Codex's tool list in about 20 ms. The script serves
stdio only when node runs its own file (`runsAsBridge`): a proof's bundle
that inlines it through appMcpHttp.ts has the bundle's URL as both
`import.meta.url` and argv[1], and once ran the bridge in place of the proof.

- **One thread per token.** `registerAppMcpThread(id, config)` builds a
  `bridgeFor` from the environment `bridgeMcpConfig` would hand a child, and
  keys it by the SHA-256 of the thread's `TEMP_CODE_APP_TOKEN`. A request's
  `Bearer` token picks the thread; `httpRefusal` then judges it as the child's
  own endpoint would (above), and every call carries that thread's session and
  token, last, for `bridgeCallRefusal`.
- **Opens and closes by itself.** The endpoint opens with the first thread and
  closes, socket and all, with the last; `setAppBridge` (set again or taken
  away) ends every thread (`onAppBridgeEnd`). A thread's `close()` cancels its
  running calls (`app.computerCancel`, `app.workCancel`, `app.askCancel`), as a
  child's exit did, and its token is refused from then on.
- **Who uses it.** Antigravity always (antigravityTools.ts; an endpoint that
  cannot open fails the start in words). Codex and Muse through
  `httpAppTools` (drivers/harness/httpAppTools.ts → `appToolsOverHttp`): the
  thread's entry becomes `{url, http_headers: {Authorization}}` for Codex
  (0.170 takes `mcp_servers.<name>.url`) and `{transport: 'streamableHttp',
  url, headers}` for Muse (museProtocol.ts `mcpServersOf`). Where the endpoint
  cannot open, the driver starts the child as before. Each driver closes its
  thread at dispose and on a failed start.
- **The switch.** `TEMP_CODE_APP_TOOLS_STDIO=1` in the server's environment
  puts Codex and Muse back on the child.

## Proof scripts

A proof that calls `app.*` as a thread gives its isolated instance
`TEMP_CODE_APP_TOKEN_SEED` (hex; honoured only with `TEMP_CODE_USER_DATA`
set) and adds the token with `withAppToken` from `scripts/lib/appToken.ts`.
In process, after `startServer`, `bridgeMcpConfig(id).env.TEMP_CODE_APP_TOKEN`
is the thread's token.

## Tests

- `src/main/server/app-bridge.server.test.ts`: a real server and the real
  bridge script; a call naming another thread's id is refused, by the server
  with A's token and by the bridge as an undeclared argument; the bridge's own
  call lands in its own thread.
- `src/main/server/app-bridge.server.test.ts` ("HTTP mode"): the same tools as
  stdio, a call landing as its own thread, and each HTTP refusal: no token, a
  wrong one, another thread's, an Origin, another Host, another path or verb.
- `src/main/server/appMcpHttp.test.ts`: many threads on one port and one
  socket, each listed and calling as itself; every refusal; a dropped request
  cancelling its call; a close cancelling running calls and the last one
  ending the endpoint; the Codex and Muse entry and the switch.
- `src/main/server/drivers/harness/antigravityTools.test.ts`: the entry's
  shape, none without a bridge, add-ons listed, a long call's report after the
  harness has gone.
- `src/main/server/callHold.test.ts`: the hold on agy alone, the door's answer in
  time, its report, the join, a Stop, a close. Each tool's own let-go is in
  mergeReview.test.ts, reviews/engine.test.ts and orchestration.test.ts.
- `src/main/server/app-bridge.test.ts`: every forwarded request carries the
  bridge's own thread and token; undeclared arguments refused; no start
  without a token.
- `src/main/server/apptools.test.ts`: `bridgeCallRefusal` itself.
- `src/main/server/apptools-ask.test.ts`: `ask_user_question`'s checks, words,
  hold and cancel, and `TEMP_CODE_ASK` for agy alone;
  `src/main/server/sessions-held-questions.test.ts`: the registry's door (a
  card answered, Away, a master's `answer_agent`, his message, the hold and the
  pick-up, cancel and the turn's end); app-bridge.test.ts: its listing, the
  call with no deadline, its cancel and the HTTP close.
- `src/main/server/sessions-master.test.ts` ("the bridge hears which batch
  tools a thread lists"): the three flags on a chat before and after its pin,
  a plain thread and a reviewer.
