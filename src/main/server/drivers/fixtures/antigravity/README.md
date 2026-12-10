# Antigravity fixtures: what `agy acp` says, one folder per pinned version

Each `.jsonl` is one transcript, a line per step:

| step | meaning |
|---|---|
| `{"dir":"client","frame":{…}}` | the client's next frame: a call by its method, an answer by its id |
| `{"dir":"agent","frame":{…}}` | what agy writes back (an answer takes the id the client really used) |
| `{"dir":"text","text":"…"}` | a stdout line that is no frame |
| `{"dir":"stderr","text":"…"}` | a stderr line |
| `{"dir":"exit","code":2}` | the process dies |
| `{"dir":"wait","ms":100}` | that long passes |
| `{"dir":"include","file":"…"}` | another transcript, played in place |

`harness/antigravityFakeAcp.mjs` plays one (`FAKE_AGY_TRANSCRIPT`) as a stand-in
`agy acp`; the engine and driver tests run against it. A frame the transcript did
not expect ends the play, so a transcript is also a statement of what the driver
sends and in what order.

Most files were written or recorded signed out. Three were recorded signed in, on
2026-12-09, on the profile Landon signed in on the box (G8, "Recorded signed in"
below). No file here holds a credential, an email or an account id: each live line
went through scripts/agy-live/scrub.ts (tokens, bearer headers, emails, account
ids), and the box's profile and work paths read `/profile` and `/work`.

## 1.5.26 (ACP protocol 1)

**Recorded** from Google's binary on the box, 2026-12-08, signed out, in a scratch
profile, in the driver's own call order:

- `signed-out.jsonl`: `initialize` (the whole answer: capabilities in camelCase and
  in snake_case both, `_meta.antigravity`, four auth methods), `authenticate`
  refused `-32603` "No browser is available here…" (the child runs with
  `SSH_CONNECTION` set, so agy can open none), `session/new` refused `-32000`
  "Authentication required".

Also seen in that run and kept as facts, not files: `initialize` answers protocol 1
whatever is asked (99 → 1); with a display and no `SSH_CONNECTION`, `authenticate`
tries a browser and answers `-32603` "Couldn't sign in: couldn't open a web
browser…"; `session/resume`, `session/load` and `session/prompt` answer the same
`-32000` signed out; an unknown method answers `-32601`.

**Written**, not recorded: every other file. Each opens with the recorded
`initialize` answer, byte for byte (`antigravityProtocol.test.ts` holds that), and
goes on in the shapes T3 Code's adapter reads from a signed-in agy
(github.com/pingdotgg/t3code at `29426f3`): `authenticate` answered `{}`,
`session/new` with `configOptions` (a `model` select and a `thought_level` one),
`available_commands_update`, `agent_message_chunk`, `agent_thought_chunk`,
`tool_call` and `tool_call_update` with agy's `rawInput` (`CommandLine`, `Cwd`) and
`rawOutput` (`combinedOutput`), the `update_steps` checklist, `usage_update` at a
reply's end, `session/request_permission` with `allow_once`, `allow_always` and
`reject_once` options, a question as a permission whose call id starts
`interaction_`, `stopReason` `end_turn`, `cancelled` and `refusal`. The live proof
(G8) checked the shapes it met against a signed-in agy; "Recorded signed in" says
which, and docs/agents/antigravity.md "Live proof" what each answered.

**Recorded signed in**, 2026-12-09, through scripts/agy-live/acp-capture.ts and the
logging agy (scripts/agy-live/tee.mjs), cut by scripts/agy-live/fixture.ts:

- `catalog.jsonl`: the model probe (`--models`), whole.
- `usage.json`: `agy usage --json`'s stdout.
- `turn-mcp.jsonl` (`--mcp`): one turn calling `echo_back` on a loopback MCP server
  of the capture's own: agy reads the tool's schema from
  `/profile/antigravity-acp/mcp/probe/echo_back.json`, then calls `call_mcp_tool`
  with `{ServerName, ToolName, Arguments}`; each is asked for with options `allow`
  (`allow_once`) and `deny` (`reject_once`). Played after `open.jsonl`, the session
  id is `open.jsonl`'s.

**Recorded signed in**, 2026-12-10, the same way (`--subagent`), each played after
`open.jsonl` with its session id, `available_commands_update` left out:

- `turn-subagent.jsonl`: agy's own `invoke_subagent` (kind `other`, `completed` at
  once, no ask), then the subagent's `run_command` on the thread's own session id
  with call id `40cc6ad1-…:call_…`, and its permission ask (the capture allowed it;
  the driver refuses it).
- `turn-subagent-denied.jsonl`: the same prompt with Docket's `hooks.json` in the
  profile's config: `invoke_subagent` ends `failed`, "tool call denied by pre-tool
  hook: " and the reason; no subagent runs.
- `turn-edit.jsonl` (`--edit`, 2026-12-10): two turns, every ask allowed. The first
  edits seeded files with agy's own tools: `edit_file` with `{Path, Target,
  Replacement}`, then with `{Path, Edits}`, `write_file` with `{Path, Content}` (a
  new file) and with `{Path, Content, Append: true}`; each closing frame carries
  the ACP `diff` of the whole file (no `oldText` for the new one). The second runs
  `ls` on a missing folder: `rawOutput` is `{output, exit_code: 2}`, the output
  under agy's header and in CRLF. The handshake is left to `open.jsonl`, its
  session id taken; the work folder reads `/work`.

| file | what it holds |
|---|---|
| `open.jsonl` | the opening the turn files include: `initialize`, `authenticate`, `session/new` |
| `turn-stream.jsonl` | a streamed turn: thought, text, `usage_update`, the answer's token counts |
| `turn-tool.jsonl` | a shell call with output, an edit with a diff, the checklist twice (its closing frame repeats the steps, as the live 1.5.26 does) |
| `turn-plan-repeat.jsonl` | two turns, the same checklist in each: the repeat dedupe clears per turn |
| `turn-approval.jsonl` | a command asked for twice: the client answers once to allow, once to reject |
| `turn-approval-edit.jsonl` | an edit asked for once |
| `turn-question.jsonl` | agy's own question, as a permission request (written, never seen live) |
| `turn-ask-question.jsonl` | recorded 2026-12-10 (`acp-capture.ts --question`): agy asked to put a choice to the user calls its `ask_question` tool, prints the options as text and ends the turn, with no permission request |
| `turn-cancel.jsonl` | an ask open, then the client's `cancelled` answer and `session/cancel`; `stopReason: cancelled` |
| `turn-steer.jsonl` | a second `session/prompt` mid-turn: the first is answered `end_turn`, the turn goes on under the second; the host-line whisper plays it too |
| `turn-background.jsonl` | recorded 2026-12-10 (`acp-capture.ts --background`): `run_command` with `WaitMsBeforeAsync`, "started" and the usage reading while it runs, the command's end and agy's word on it, then the prompt's answer; the handshake left to `open.jsonl`, the session id and the profile path (`/profile`) rewritten |
| `turn-background-message.jsonl` | written in that shape: his message sent into the prompt agy holds behind a dev server, answered, then the command's end |
| `turn-refused.jsonl` | written from the box's 2026-12-10 logs: a thought, then agy's chat line for Google's mid-stream "INVALID_ARGUMENT (code 400)" and `end_turn`; the test writes agy's error step into the session log while the turn runs |
| `turn-quota.jsonl` | "5-hour usage limit reached. Resets in 4h12m3s." and `stopReason: refusal` |
| `turn-select.jsonl` | `session/set_config_option` for the model, then the thinking level |
| `catalog.jsonl` | recorded: the model probe (`antigravityCatalog.ts`): each model but agy's pick chosen once for its thinking levels, then the pick again |
| `turn-mcp.jsonl` | recorded: an MCP tool through agy's lazy loader, both asks allowed |
| `turn-edit.jsonl` | recorded: the four edit shapes with their diffs, then a command that exits 2 |
| `turn-compact.jsonl` | a turn, then `/compact` as a prompt with the context reading before and after |
| `turn-die.jsonl` | the process dying mid-turn with a line on stderr |
| `turn-own-reply.jsonl` | a command left running when its turn ends; later it ends and agy replies with no prompt open |
| `resume.jsonl` | `session/resume` taken, then a turn |
| `resume-load.jsonl` | `session/resume` refused, `session/load` with its replay, then a turn |
| `resume-lost.jsonl` | `session/resume` refused `-32002`: agy has no such session |
| `resume-refused.jsonl` | resume and load both refused in other words |
| `resume-signed-out.jsonl` | the recorded `authenticate` refusal, then `session/resume` refused `-32000` |
| `sign-in-link.jsonl` | a sign-in link on stdout in place of an answer |
| `usage.json` | recorded: `agy usage --json` signed in: two groups, each a `weekly` and a `5h` bucket, the unused group's reset `1970-01-01T00:00:00Z` (`antigravityUsage.ts`); not a transcript |
| `usage-signed-out.json` | `agy usage --json` with no sign-in, in words assumed from ACP's refusal; not a transcript |

## 1.1.1 (ACP protocol 2)

`handshake.jsonl`: T3 Code's recorded `initialize` answer of an older server
(`agy_acp_server_1.1.1`, their `packages/effect-acp/test/fixtures/antigravity-initialize.json`):
protocol 2, SSE MCP, audio prompts. That agy is below Docket's version gate; the
file is here because the driver must refuse a protocol it has no folder for, in
plain words (`readHandshake`, `AGY_PROTOCOLS`).

## A new pinned version

Record `signed-out.jsonl` from the new binary first. If its `initialize` answer
names another protocol, add the number to `AGY_PROTOCOLS`
(`harness/antigravityProtocol.ts`) only with a folder here that proves the driver
against it.
