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

No account was signed in for any of this, and no file here holds a credential.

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
(G8) should record each of these from a signed-in agy and replace the written file.

| file | what it holds |
|---|---|
| `open.jsonl` | the opening the turn files include: `initialize`, `authenticate`, `session/new` |
| `turn-stream.jsonl` | a streamed turn: thought, text, `usage_update`, the answer's token counts |
| `turn-tool.jsonl` | a shell call with output, an edit with a diff, the checklist twice |
| `turn-approval.jsonl` | a command asked for twice: the client answers once to allow, once to reject |
| `turn-approval-edit.jsonl` | an edit asked for once |
| `turn-question.jsonl` | agy's own question, as a permission request |
| `turn-cancel.jsonl` | an ask open, then the client's `cancelled` answer and `session/cancel`; `stopReason: cancelled` |
| `turn-steer.jsonl` | a second `session/prompt` mid-turn: the first is answered `end_turn`, the turn goes on under the second |
| `turn-quota.jsonl` | "5-hour usage limit reached. Resets in 4h12m3s." and `stopReason: refusal` |
| `turn-select.jsonl` | `session/set_config_option` for the model, then the thinking level |
| `catalog.jsonl` | the model probe (`antigravityCatalog.ts`): each model chosen once for its thinking levels, then the first again |
| `turn-compact.jsonl` | a turn, then `/compact` as a prompt with the context reading before and after |
| `turn-die.jsonl` | the process dying mid-turn with a line on stderr |
| `turn-own-reply.jsonl` | a command left running when its turn ends; later it ends and agy replies with no prompt open |
| `resume.jsonl` | `session/resume` taken, then a turn |
| `resume-load.jsonl` | `session/resume` refused, `session/load` with its replay, then a turn |
| `resume-lost.jsonl` | `session/resume` refused `-32002`: agy has no such session |
| `resume-refused.jsonl` | resume and load both refused in other words |
| `resume-signed-out.jsonl` | the recorded `authenticate` refusal, then `session/resume` refused `-32000` |
| `sign-in-link.jsonl` | a sign-in link on stdout in place of an answer |
| `usage.json` | `agy usage --json` signed in: two groups, each a `5h` and a `weekly` bucket (`antigravityUsage.ts`); not a transcript |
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
