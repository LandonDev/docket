# Provider traffic: the gateway, and Codex needs 0.162.1+

Every Claude and Codex child sends its API traffic to a loopback gateway
(src/main/server/gateway.ts) that swaps in the account the thread is
routed to (aliax-core's `forward`). Two listeners:
- **One plain-http port** is the marker's `url`. Aliax's shim (8787, TLS on
  8789) forwards terminal traffic here when we own the marker, and Claude
  children carry their `~t=<thread>;a=<account>[;pin=1]` scope on this
  port's path (endpoint.ts `routeUrl`), after a `scoped-routes` feature
  probe of whoever answers.
- **The marker is judged by more than its pid.** A hard restart leaves it, and its pid goes to another program; the
  shim then sent every request to a dead port until the file was set aside (2026-12-28). aliax-core's `isLive` wants
  the machine and the process up before the claim (`claimedAt`). At its start, on each change of the marker and every
  30 seconds, `claimIfFree` (gatewayHost.ts) asks the port of another temp-code whose pid is in use (`askHolder`): one
  that answers keeps the marker; a refused one loses it at once when its process is not the one that claimed, else
  after a second refusal two seconds later.
- **The route beats the person's settings.** The CLI applies every settings
  file's `env` over its process env, and a thread's config dir links the
  person's ~/.claude/settings.json (skills/claudeRoots.ts). Aliax once wrote
  `env.ANTHROPIC_BASE_URL: http://127.0.0.1:8787/claude` there for a
  terminal `claude`, so until 2026-12 every Claude thread on such a Mac
  reached the gateway unscoped: it spent from the current Aliax account (the
  giver), or got core's 503 "no usable sign-in" where the vault has none (an
  own Mac). `spawnClaude` (claudeWarm.ts `pinClaudeRoute`) now repeats a
  routed spawn's `CLAUDE_ROUTE_ENV` keys (base URL, unix socket, auth token,
  API key, OAuth token, the Bedrock/Vertex/Foundry/gateway switches; a key
  the env lacks as '') and a Meta row's model pins in its `--settings`,
  with `apiKeyHelper` off: flag settings rank above the user, project and
  local files. It runs after the warm pool keys the spec, so a warm process
  pins its own `~w=` address and shapes still match. Proof on the real CLI:
  drivers/claudeRoute.proof.test.ts. Core's own no-credential 503 (`fail`,
  `aliax_proxy`) leaves the gateway with `x-should-retry: false`
  (gatewayCore.ts `noSignInRefusal`), so the CLI ends the turn at once; the
  card says "No usable Claude sign-in on this computer" (failureKind.ts),
  never an overload, and the host does not resume it. A 503 the CLI does
  retry (an Aliax-owned shim's) reads "Retrying", not "Provider overloaded":
  only a 529 is that (sessions.ts `phaseLine`).
- **One https port per codex thread.** Codex 0.158+ refuses an http
  `chatgpt_base_url` and keeps only the ORIGIN of an https one for the
  sampling call (`<origin>/backend-api/codex/responses`), so a path scope is
  lost. Instead `routedEndpointFor('codex')` asks the gateway for a port of
  the thread's own (`scopedCodexUrl`); the listener rewrites `/backend-api/*`
  and `/codex/*` into the scoped path core parses (`scopedCodexPath`) and
  refuses WebSocket upgrades so codex drops to its HTTP stream at once.
  Codex children never use the shim. The certificate is Aliax's pair in
  ~/.aliax/tls when present, else an app-owned CA + leaf under
  `<userData>/tls` (src/main/server/tls.ts); children trust it through
  `CODEX_CA_CERTIFICATE` (harnessEnv), so no Keychain step is needed.
  `TEMP_CODE_GATEWAY_TRACE=1` logs one line per forwarded request (its
  finish ends `client hung up` when the CLI left before the answer was whole).
  `TEMP_CODE_GATEWAY_SHAPE=1` (an isolated instance only, `shapeEnabled`)
  parses each scoped request's body, decoding its content-encoding (codex
  sends zstd), and logs one `[gateway:shape]` JSON line per request: every
  part by bytes (system blocks, each `Contents of <path>` file in a
  `<system-reminder>`, tools by MCP server, Responses input items by role and
  type, every other field), joined with the answer's input usage
  (src/main/server/gatewayShape.ts). Without the flag no body is parsed.
  `bun run script:measure-first-request` reads these lines
  (docs/agents/prompt-overhead.md).
- **Codex's sign-in mode** (drivers/codexSignIn.ts). Codex honours
  `chatgpt_base_url` only in ChatGPT sign-in mode. With no auth.json it is in
  API-key mode with no key and calls `api.openai.com/v1/responses` itself: the
  gateway never sees the request and the thread stops on 401 "Missing bearer
  or basic authentication" (the Mac mini, 2026-12-17, whose Codex nobody had
  signed in to by hand). So where the person's Codex home (`$CODEX_HOME`, else
  `~/.codex`, `%USERPROFILE%\.codex` on Windows) holds no auth.json, the
  driver resolves the thread's port first and starts the app-server with
  `-c chatgpt_base_url="<port>"` on its argv (model/list and the usage reads
  go there too), never warm; `initialize` opts into the experimental API;
  then, if `account/read` finds no account (a keyring sign-in is left
  alone), `account/login/start {type: 'chatgptAuthTokens'}` signs it in with
  placeholders: an unsigned JWT with no `exp` and the account id
  `docket-routed`. Codex keeps such tokens in memory alone (its ephemeral
  store; codex-rs app-server-protocol v2/account.rs, the same shape from
  0.158.0 to 0.178.0) and never refreshes them on a clock; after a 401 it
  asks the client (`account/chatgptAuthTokens/refresh`) and the driver
  refuses, since the gateway already replayed that 401. The gateway replaces
  the Authorization header on every request and drops a `chatgpt-account-id`
  carrying the placeholder (`dropRoutedPlaceholder`), so the placeholder
  never leaves the machine; it is written to no file and no log. An
  auth.json that exists is never opened: only its presence is asked. Why not
  a file: a placeholder auth.json in `~/.codex` would sign in his terminal's
  codex too, which goes to chatgpt.com directly and would send it there and
  refresh it at auth.openai.com; a Docket-owned `CODEX_HOME` would move every
  thread's rollouts and resume. No config key forces ChatGPT mode without a
  sign-in (`forced_login_method` only refuses the other mode). The trade:
  `chatgptAuthTokens` is marked internal and experimental, so a Codex that
  drops it fails at start in his words (`CODEX_SIGN_IN_REFUSED`). With no
  account to route (no gateway port) the thread refuses before it spawns
  (`CODEX_NO_ACCOUNT`); the Agent apps row says the same while Codex is
  installed with no auth.json and no Codex profile (`codexRowWarning`, from
  `doctor.get`), and the raw 401 reads "Codex is not signed in on this
  computer" (failureKind.ts). Codex installed after boot: a `doctor.get`
  that finds it where the boot's version read found none
  (`noticeCodexFound`), and every install or update of it, read its version
  and speed tiers again and tell the linked hosts (`codexAppeared`); the
  gateway's port, certificate and routing never depended on the CLI. Owed: a
  live run on a scratch macOS user with no `~/.codex/auth.json` and an
  admitted Codex account (a Mac thread): install Codex from Agent apps,
  start a Codex thread, see a reply and a `gateway-dispatch` in its trace,
  and no auth.json made.
- **Antigravity takes no gateway lane.** A thread on provider `antigravity`
  runs Google's unmodified `agy acp` (drivers/antigravity.ts), and that child
  makes its own calls to Google under the sign-in in its own profile folder.
  Nothing of it passes through the gateway: no port, no scope on a path, no
  bearer swapped in, no account header, no `routedEndpointFor`, and
  `harnessEnv`'s gateway variables mean nothing to it (`agyEnv` drops every
  inherited `GEMINI_*`, `GOOGLE_*` and `AGY_*`). The reason is Google's terms
  for Antigravity, section 6: running the unmodified harness behind another
  interface over ACP is allowed; using its OAuth token in other software, or
  making the harness a model proxy, is not, and accounts are suspended for it.
  So Docket never holds the token and never stands between agy and Google, and
  `agy`'s `--cloud_code_endpoint` flag is never set. What follows from that:
  the gateway sees no refusal of an Antigravity turn, so its failure kinds come
  from agy's own words (failureKind.ts, the `antigravity` branch: ACP `-32000`
  is signed out, a spent 5-hour or weekly window is `rate_limited` with the
  reset agy named, a 503 is `rate_limited`/`transient`); there are no response
  headers to read usage from, so quota comes only from `agy usage --json`
  (antigravityUsage.ts: each profile at most once in 5 minutes, its `5h` and
  `Weekly` windows on the account's row and from there in the Accounts
  snapshot); and a limit stop waits on the thread's own row
  (`limitProviderOf`, `agyRowOf` in sessions.ts). A thread holds its Google
  account (`hold` in `chooseAccount`): it moves only by his pick (the composer's
  Google account control, the failure card, the limits strip's Switch account,
  all `session.reroute {account}`), or at a quota stop by the host's switch
  `limits.agySwitch`, on by default. [antigravity.md](antigravity.md) "Quota",
  "Holding and switching"
- **The byte path runs in its own process.** On the Mac and the box the
  listeners, the forward, the SSE relay and the upstream pools run in an
  Electron utility process (`out/main/gateway.js`: src/main/gatewayProcess.ts
  → server/gatewayChild.ts, forked by src/main/gatewaySpawn.ts), not on the
  main process's one JavaScript thread. `GatewayCore` (server/gatewayCore.ts)
  is the byte path wherever it runs and asks a `ControlPlane` for accounts:
  `InProcessControl` (gatewayControl.ts: aliax-core's own reads and the
  server's hooks) in main, `PortControl` over a MessagePortMain in the child
  (protocol in gatewayWire.ts). Main (`GatewayHost`, gatewayHost.ts) keeps
  the marker (main's pid, the child's port), the TLS pair, the vault, the
  Keychain, every refresh and `askOwner`, the routing hooks, and mirrors of
  `url()`, `status()`, the codex ports and the warm map; it pushes the
  accounts the forward reads (names, pins, usage reports, the out marks)
  when the pickable set moves (`AccountsService.onPickable`; the out marks
  also after every 401 and answer), answers credential misses (the child keeps a credential until a
  minute before its token ends; a vault save or a 401 drops it), and gets
  one `response` message per answer with the limit headers. aliax-core's
  `ForwardHooks.accounts` is what keeps the child's copy of core off the
  vault. `adoptWarm` resolves on the child's word and the adopted CLI's
  stdin waits for it (`holdStdin`). A child that exits is respawned on the
  same ports (streams in flight are cut; the SDKs retry); three exits in a
  minute and the gateway runs in main (GatewayCore + InProcessControl), as
  it always does in tests and the in-process proofs. Child log lines read
  `[gateway:<pid>]`; `doctor.get` names the mode, pid and restarts.
  Proof: `bun run script:e2e-gateway-process`.
- The installed codex version is read once at boot (drivers/codexVersion.ts)
  and catalog rows with `minCodexVersion` above it are hidden everywhere
  (picker, spawn table, app tools). GPT-6.1 Sol and GPT-6 Sol need 0.162.1.
- GPT-6.3 Astra (`gpt-6.3-astra`, 2026-12-11), then GPT-6.2 Sol
  (`gpt-6.2-sol`) and GPT-6.2 Astra (`gpt-6.2-astra`), lead the shared
  Codex catalog. All three offer low through ultra effort and start at
  medium; 6.3 Astra lists Persistent after Ultra ("Persistent mode" below);
  the provider default stays GPT-5.6 Sol. The 6.2 rows need Codex
  0.170.0; 6.3 Astra is listed only by Codex 0.177.0 and later, so an
  older install hides it. 6.3 Astra takes text, images and audio, runs a
  272k window in Codex (the API's is 1.05M), or 872k when the thread asks
  (Large window, below), and offers the Fast tier (`priority`), never
  Ultrafast. The desktop picker and spawn tools read these rows; speed tiers
  come from the serving CLI's `model/list`, the windows from the row
  (`context`, `largeContext`). Official IDs:
  [6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra),
  [6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol),
  [6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra).
- Codex runs a turn on fallback model metadata (a 258,400 window, every
  tool inline) for a model its `model/list` does not name yet; one Mac
  thread's first request was 309k tokens that way and compacted after every
  request. The driver's first send waits for `model/list` to name the
  thread's model beside the MCP gate (`MODEL_LIST_WAIT`: every 250 ms, 10 s
  at most; an answer with no list says nothing and waits no more). Both gates
  start when `thread/start` or resume answers, not at the first send: the
  list's wait is the connection's, reused by every later send, and each ask
  carries the time left, so a list that never answers releases the turn at
  10 s. The MCP gate (20 s at most, 1 s once the app's own server is up:
  `MCP_REST_MS`) ends when `mcpServerStatus/list` on the
  thread answers with every server settled (Codex 0.170 holds that answer
  until each first server has started or failed; `mcpSettledOf`); an older
  app-server keeps the startup statuses and their 500 ms grace. A Work
  thread whose list names a server but the app's is stopped as the status
  check stops it. The driver writes
  `[codex] <id>: <model> not in model/list after 10s: first turn may run on
  fallback metadata` to stalls.log at the cap, and `first turn on fallback
  model metadata (window 258400)` once per handle when a listed model still
  reports that window and the home's catalog cache (`models_cache.json`,
  `listedContextWindow`) does not give the model that same window: a listed
  272k model (GPT-6.3 Astra, 272,000 at 95%) reports 258,400 by right
  (drivers/codex.ts, `recordDriverNote` in stalls.ts).
  Its `contextCompaction` items are `compaction` events: start at the item,
  done at the next token reading with `preTokens` and `postTokens` (or at the
  turn's end), so the thrash guard and the compaction row see Codex too.
- **Large window** (GPT-6.3 Astra): a row's `largeContext` (872,000; `context`
  272,000) is the window a thread may ask for. Off by default: his pick of the
  large size in the composer's Context select (the row's sizes, "Requests past
  272k bill double" under the large one) stamps the thread's `context1m`, as
  Claude's 1M does: it holds through every resume, and his change on a live
  thread boots the harness again at the new size (`tune`). Remembered
  settings never carry a choice with a cost note (`preferredModelSettings`),
  and the spawn tools never set it (`supportsContext1m` stays Claude's). The
  driver adds `model_context_window` to `thread/start`'s config, which resume
  sends too (`largeWindowConfig`), only when the thread has it and the CLI runs
  the row (`largeWindowOf` reads no row hidden by `minCodexVersion`). Codex then
  reports 828,400 (95%), which the meter and the model mark ("872k") read; a
  report under 90% of the ask writes one driver note. His move to a model with
  no large window drops the stamp (`keepsWiderWindow`, sessions.ts) and boots
  the harness again at that model's window, where Codex compacts as for any
  shrink; failover keeps the model and the window. Live proof (2026-12-11, Codex
  0.177.1 behind the gateway: asked 872,000, reported 828,400, the turn answered):
  `bun --preload scripts/lib/electron-stub.ts scripts/e2e-codex-cli-gateway.ts
  --codex <bin> gpt-6.3-astra:low:large`; through the registry, `bun
  scripts/e2e-newmodels.ts gpt-6.3-astra:large`.
- **The box's Codex floor is 0.177.1** (`MIN_CODEX`, scripts/box/85-temp-code.sh,
  2026-12-11): Codex lists GPT-6.3 Astra from 0.177.0. A CLI is proven behind
  the real `GatewayCore` before it becomes the floor: `scripts/e2e-codex-cli-gateway.ts`
  (`--codex <bin>`, a scratch CODEX_HOME with a copy of the sign-in it deletes,
  the driver's boot frames, one turn per model; report and gateway log in
  /tmp/tc-codex-cli-gateway). On 0.177.1 `model/list` named `gpt-6.3-astra`
  from the CLI's own list (no models request reached the port), the boot
  answered and asked nothing back (no `currentTime/read`), and each thread's
  first sampling call tried a WebSocket upgrade at `/backend-api/codex/responses`,
  took the 426 and went on with `POST /codex/responses` over HTTP. No
  `responses_lite` or other new path: the rest were `/ps/plugins/suggested/codex`,
  `/api/codex/accounts/check` and `/api/codex/ps/mcp`, each 200 or 204. The one
  Codex account was out of usage, so both `gpt-6.3-astra` and `gpt-6.2-astra`
  came back 429 `usageLimitExceeded`, which `limitField` and `failureKindOf`
  read as `rate_limited`; the gateway needed no change. The text names the
  window `5h` though `account/rateLimits/read` reports the weekly one (10,080
  minutes). A turn that answers waits for the account's reset. A Mac or PC
  takes 0.177.1 from Settings → Agent apps, Update on the Codex row; the box
  from that row on its page, or stage 85 reapplied as root (box-update never runs it).
- What Codex 0.177.1 sends, and the driver with it (GPT-6.3 Astra, audit
  `.temp-code/reports/ktIzHyZId5Sc.md` slice B; codex-astra.test.ts):
  - A turn no send of the app's started (`turn/started` with no turn/start
    out, no turn open and no compaction asked: a goal's next step, a
    persistent run going on) sets the row running, so the idle sweep never
    takes the harness for idle. After his Stop, with no send of his since,
    such a turn is interrupted at once and its end is no turn of the thread.
  - The model's `sleep {durationMs}` item is the `sleeping` phase: the row's
    line reads "Waiting 30m" (`phaseLine`, `sleepSpan`) and its `busyWith`
    carries `since` and `until`, so the amber "no output" never draws and
    the notifier sends no stuck while it holds; its silence counts from the
    wake (remote/notifier.ts `sleepUntil`).
  - Effort and speed ride each `turn/start` (`codexDriver.liveTune`): the
    driver reads the row at each turn (`DriverCtx.meta`), sends `effort`
    every time and `serviceTier` only when it moved from what the thread
    holds (null puts the standard tier back). The registry boots nothing
    for an effort or a speed change on such a harness (`staleHandle`,
    `applyRunSettings`, `tune`); a model or 1M change still does.
  - Inputs (`codexInputs`): a picture goes as `localImage` only for png,
    jpeg, gif and webp; a sound (attachment kind `audio`) as `localAudio`
    only when the thread's model lists `audio` in `model/list`'s
    `inputModalities` and the file is wav, mp3, m4a, webm or ogg; anything
    else rides as an `Attached file:` line. The CLI checks neither. A window
    sends a sound as kind `file` with its mime (an older host takes it); the
    host stamps `audio` at send (`withAudioKind`, contract-attachments.ts).
  - Stops (`codexErrorOf`): `codexErrorInfo` first. `usageLimitExceeded`
    takes its window from the newest snapshot of each bucket: the model's
    own spent bucket names the model, the account's (`codex`) by length
    (10,080 minutes is `weekly`), with `resetsAt` on the error's `limit`;
    the text decides only when neither says. The spend-limit kinds read in
    plain words as `credits`; `bioPolicy` in plain words.
  - Usage snapshots go to `observeCodexSnapshot` a bucket at a time with
    its `limitId` (`codexBuckets`; a read's `rateLimitsByLimitId`, the
    account's own bucket last), filed under the account that answered the
    thread's newest request (`DriverCtx.accountOf`, the row's account).
  - Rows: `imageGeneration` is an `image_generation` tool row whose result
    is the saved file's path; `model/rerouted` a `harness` notice "Moved to
    <model>"; `warning`, `guardianWarning`, `configWarning` and
    `deprecationNotice` one driver note per text; a goal `blocked`,
    `usageLimited` or `budgetLimited` a goal row with `held` ("Goal
    blocked: …"); a web step's `openPage` and `findInPage` say "Opened
    <host>" and "Found '<words>' in <host>" (toolPhrase.ts) and board the
    page in a research tree; reasoning streams its summary alone, a blank
    line between parts (`summaryPartAdded`), as the final item joins them.
  - An item type the driver does not draw (`CODEX_MAPPED_ITEMS`), and an
    `agentMessage` with `questions` or a `delivery` other than `async`, is
    one driver note per type per thread: `[codex] <id>: unmapped item
    <type>`. A message sent while the model works (`delivery: "async"`,
    persistent mode's `send_message_to_user_async`) is an assistant row
    ("Persistent mode" below, the live turn).
  - A command the model left running to poll later (a `commandExecution`
    that completes with a `processId` and no exit code) holds the harness
    (`DriverHandle.holdsHarness`, read by the sweep and the reclaim) until a
    later call on that process ends with a code; a dispose under one writes
    the `harness` notice "Background command stopped".
  - Still waits for a live 6.3 turn: whether `processId` marks a live exec
    session as read here, a generated picture drawn in the row, and the
    reply to a `localAudio` input. `fixtures/codex/` holds the refused 6.3
    turn, the one persistent turn that ran (2026-12-11) and one sample of
    each 0.177.1 item.
- Vendor rows: Meta's `muse-wonder-1.0` and `muse-spark-1.3` sit in the
  catalog under both the claude and codex harnesses with `vendor: 'meta'`
  (`isMetaModel`) and a native 1,048,576-token window, so
  `supportsContext1m` is false and `[1m]` is never appended. The effort
  ladder (`REASONING_LEVELS` in src/shared/catalog.ts, the one list every
  reasoning enum reads) starts at `minimal`, which only the codex Meta rows
  list (the Claude CLI takes low..max); `fitReasoning` moves a rung a model
  lacks to its nearest, so minimal lands on low. The picker groups them
  under a "Meta" heading with Meta's mark (chrome/HarnessIcon.tsx `MarkId`;
  no model row draws a glyph, and out of its tab, in search and favorites,
  a row ends its name with its harness, since one model is offered under
  several), only
  while the thread's host holds a Meta key (`useAccounts`: no key, no rows
  in the Claude and Codex tabs, favorites or search; the Muse harness's own
  rows ride the subscription and never hide), and the
  board row's model mark draws it.
- The Meta Model API (Muse Wonder 1.0, Muse Spark 1.3) is the third
  upstream, behind the same two lanes. A Meta key is an account of the
  `meta` service in aliax-core (`accounts.saveApiKey`: the `LLM_<id>_…`
  shape checked, the key presented to `GET /v1/models` once, saved as a
  static ownerless profile whose account is the numeric id in the key, so
  the same key twice is one row; its usage report is that probe: "pay as
  you go", or "key revoked" with `expired`); it syncs like a one-year token
  (every host holds it, a tombstone removes it). A thread's accounts come
  from `routedProviderOf(provider, model)` (src/shared/accounts.ts): `meta`
  for a vendor row under any harness, else the harness; chooseAccount,
  resolvePin, the registry's expectAccount/liveLoad/refreshAccounts, the
  pins, the chip and the failure kinds all read it, and the route carries
  `service: 'meta'`, which `routeUrl` writes as `;s=meta` after the model
  (the codex https port's scope carries it too). The gateway reads the
  scope's service for the upstream (`https://api.meta.ai`, the lane's own
  path: `/v1/messages` or `/v1/responses`), the credential (`Bearer
  LLM_…`, no x-api-key, the CLI's chatgpt-account-id dropped), the limit
  classifier (a Meta 429 is transient with Retry-After: never replayed onto
  another key, since two keys of one team share the bucket; the host's
  headroom cooldown moves the NEXT turn) and the trace line (`service=meta`);
  every answer reaches the host with its `serviceId`, so headroom and the
  out marks land on the keys (Meta's `x-ratelimit-{limit,remaining}-
  {requests,tokens}` set is the one headroom.ts already parses; no reset).
  The key never reaches a child: the claude driver runs a Meta row in token
  mode (`metaClaudeEnv`: `ANTHROPIC_AUTH_TOKEN=routed` for the gateway to
  swap, haiku and sonnet pinned to Spark 1.3, opus and the subagent model to
  the thread's own, tool search on, never `[1m]`), the codex driver writes
  `model_providers.meta` on the thread's scoped https port plus `/v1` with
  the Responses wire and `TEMP_CODE_META_KEY=routed` as its `env_key`, the
  native window and reasoning summaries, no `chatgpt_base_url` and no
  `service_tier` (`metaCodexConfig`). A Meta model with no key on the host
  is refused at the send with "No Meta Model API key on this host"
  (`NO_META_KEY_MESSAGE`, kind `account_unknown`, the card offers Add key…),
  never sent unscoped to Anthropic or OpenAI; a 401/403 on a Meta route is
  `key_invalid` (Open accounts), 402 or billing words `quota`, 429
  `rate_limited` with Retry-After's seconds. `api.meta.ai` stays on
  Electron's `net.fetch` (not pooled) until the live smoke's trace says
  undici reuses h2 there. Proof: `bun run script:e2e-meta-routing` (a fake
  api.meta.ai, two keys, a claude-lane and a codex-lane turn, the 429
  cooldown); docs/box.md "Meta Model API".
- Speed tiers come from each CLI, never assumed: codex's `model/list`
  serviceTiers (drivers/codexTiers.ts) and claude's `supportedModels()`
  supportsFastMode, asked on the first claude init of a boot and cached as
  `claude.speedTiers` (drivers/claudeTiers.ts); the model menu offers only
  the listed tiers, and the drivers send a tier only when it is listed.
- A dev instance is not the marker owner, so core does not refresh codex
  tokens there: an account whose stored token lapsed answers 401
  ("token_expired") until the owner uses it. Pin test threads to an account
  the installed app uses, or expect that failure (its card reads
  `token_expired`).
- Every error row carries the host's verdict (`failure` on the event and the
  session row: `failureKind.ts`, stamped in `Sessions.append` from the
  harness's words, the gateway's last refusal for the thread and the
  routing), except a stop: the row of a turn the person stopped is stamped
  `stopped: true` and never classified. A turn the CLI ended itself (its
  result's `error_*` subtype, the row `turn ended: <subtype>[: <the CLI's
  first error line>]`) is kind `turn_ended`, summary `TURN_ENDED_SUMMARY`
  (the fallback's words), cause the subtype's meaning (an unmapped subtype
  reads "<harness> ended the turn and gave no reason."); a line naming a
  death or a network cut keeps that kind. No card prints the harness's raw
  line: a failure no rule names reads "The turn failed" over
  `UNKNOWN_CAUSE`. The stop rule
  (`stopping` in sessions.ts): the flag survives the `running` a question's
  or an approval's cleanup emits and a `waiting`, clears on a settle, on
  `starting` and at the top of `send()`; a Stop while the harness boots
  (`stopBooting`) puts the handle down when it lands, writes the stopped
  row and idle, and delivers nothing; a Stop on a paused turn writes the
  stopped row the pause dropped (paused takes no error row), so the turn
  closes Stopped and a batch child blocks as "was stopped". The
  transcript's FailureCard prints
  its two lines and at most
  three actions that fit the kind, Retry last, for every failure (a row
  with no verdict reads `fallbackFailure`, src/shared/failureFallback.ts,
  never the harness's raw words; Retry only where the host can continue,
  `canRetryFrom`, which admits a watching thread whose own last turn
  failed through the row's `canContinue` while `treeCanContinue`, the
  flag the rail and the cards read, still waits for its work); the tab edge prints the
  summary instead of "Failed", and the workspace popover prints it under
  the thread's title. A cap (`rate_limited`, `quota` on a picked provider
  but Meta) carries `roomElsewhere` (`AccountsService.roomElsewhere`: the
  spawn's `eligible()` over every account but the refused one) and names
  the account the gateway saw refused: with room the card is Route
  automatically, Continue on another model, Retry; with none, Continue on
  another model, Retry (the phone: Retry and the note). Continue on another
  model opens the composer's picker (`requestModelPicker(id, { onPick })`,
  called once after the picker's own change) and continues on the pick
  (`session.continue` with the model). With no room the thread is
  cap-held (`capHolds`): report and batch wakes park until a model or
  account change, a continue, the person's message or the cooldown's lift
  (`capLiftsAt`), and the host continues the thread itself once its model
  has room ("Threads resume by themselves" below). The failure also carries
  `limit` (the window, and `resetsAt`: when the model has room again on some
  account, `AccountsService.opensAt`) and `resume` (what the host owes it). A live handle whose thread moved since its spawn (model,
  effort, pin, or an account the registry moved while it was live: a
  failover, Route automatically on a watching thread, both through
  `pendingReboot`) is rebooted at the next turn start, never mid-turn
  (`staleHandle`, `rebootIfStale`; `dropHandle({ replacing: true })`
  writes no idle under the turn starting). docs/box.md
  "A failed turn says what happened". A window that refills to its limit on
  every request is `context_thrash` (src/shared/contextThrash.ts): the host
  ends a running turn, root or subagent, at the 4th compaction inside 10
  minutes (`noteCompaction` in sessions.ts: through the handle's interrupt,
  never a person's Stop; the driver's own row for the cut turn is dropped and
  the settle writes `context thrash: 4 compactions in 6 min; first request
  167k of 200k`, the first context reading after the harness's boot, and
  fails the row), and Claude Code's own "Autocompact is thrashing" line is
  the same kind. Summary "The context window keeps filling up"
  (`CONTEXT_THRASH_SUMMARY`), the cause the count as a sentence ("4 compactions
  in 6 minutes; …window.": every kind's cause ends in a period, a summary never,
  failureKind.test.ts "every cause"); the card offers Continue with 1M context
  (`use-1m`: `session.tune { context1m }` then `session.continue`) when
  `supportsContext1m` and the thread is not on 1M yet, then Continue on
  another model and Retry; the phone another model and Retry. A batch child
  failed this way blocks its batch as errored with these words. Nothing in a renderer parses an error
  string; add a kind to `FailureKindSchema`, a rule to `failureKindOf`, its
  actions to `failureActions` and the phone's `FailureActions`, and run
  `bun run gen:swift`.
- When a thread compacts (src/shared/compaction.ts, since 2026-12-06): at
  `compactionPoint(window)`, 85% of the window or the window less 43k
  (Claude Code's 32k max_tokens and an 11k margin), whichever is lower: 850k
  of a 1M window, 157k of a Standard (200k) one. Since 2026-12-24 a Claude
  thread compacts at 400k at the latest (`CLAUDE_COMPACT_CEILING`): masters
  and their sisters, builds, plans, research, reviews and subagents, since
  every call reads the whole context again. A chat he opened himself
  (`hisOwnChat`: a chat that is no master, in no batch, and that no thread
  or routine started) has no ceiling. The 1M window stays, as room for one
  large turn; no other provider has the ceiling. The context meter's amber
  (`contextTone`) and the notes reminder follow it. `claudeWindow` is the
  thread's window (the catalog's `context` with 1M on, else 200k); the driver
  turns auto-compaction on for every Claude thread, Work and masters too,
  with `autoCompactWindow` = the point + 33k, since Claude Code (2.1.280 to
  2.1.311) compacts at that window less min(max output, 20k) less 13k
  (clamped to the 100k to 1M it accepts; `TEMP_CODE_AUTO_COMPACT_WINDOW`
  overrides it for tests, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` in the harness
  env goes lower). Until then a 1M thread ran with auto-compaction off, and
  that switch also turns off the CLI's own compact-and-retry when the API
  refuses a request, so a long 1M thread ended on "Prompt is too long". The
  window rule reaches a thread at its next harness spawn (the settings ride
  the spawn's argv). Codex compacts by itself at its own point from the
  window its `model/list` names (gpt-6.2-sol 500k, 272k rows; 95% usable),
  and Muse at its own soft and hard thresholds; neither is set by the host.
- A request the API still refuses as too long (one huge tool result, a
  paste, images, a failed compaction): the CLI compacts and retries the
  request itself; when that fails too, its synthetic "Prompt is too long"
  reaches the driver, which compacts once the turn settles and sends the
  refused turn once more (`overflowRecovery` in drivers/claude.ts), the
  compaction row reading "Compacted to make room" (`compaction` with
  `overflow: true`, `OVERFLOW_COMPACTED`). A refusal of that resend, or a
  recovery compaction that never landed, fails the turn as
  `context_overflow`: "The conversation outgrew its context window", its
  card offering Compact and retry (`session.continue { compact: true }`: the
  restarted thread compacts, then continues), Continue with 1M context where
  the model has it, and Retry. Codex's "ran out of room in the model's
  context window" is the same kind. One compaction never trips the thrash
  guard, which counts four.
- Accounts across hosts (thread V): every profile in Aliax's `profiles.json`
  has an owner environment (absent = this machine) and only the owner ever
  presents a refresh token; other hosts hold access-only copies kept fresh
  over the main process's own peer links (`src/main/server/remote/peers.ts`,
  `accountSync.ts`; RPCs `accounts.push` (the giver's key alone, `give`) and
  `accounts.pull` (admin, or a given computer's device key; with `takeOver`,
  `give`), every receive path through devices/admission.ts).
  When `accounts.push` adds a profile, the host routes it at once
  (`AccountsService.routeNow`: the profiles from the vault, each kept profile
  with the usage it had, no usage ask) and sends the profile update to the
  gateway child before it answers, so no poll or forced refresh in flight
  holds the answer; an ordinary rebuild follows and reads the usage. A build
  that started before a newer picture landed is dropped (accountSync.test.ts
  "a sync that adds an account answers once the child has it").
  The vault's save hook drops cached credentials before the profile row is
  written, so the rebuild runs after the transfer lands.
  The wire's `ServiceIdSchema` (src/shared/contract-m3a.ts) names every
  aliax-core service: claude-code, codex, cursor, meta, muse-code and addon
  (until 2026-11-08 it named the first three, so a Meta key or a Muse login
  sent to another host was refused at parse; contract-m3a.test.ts). A
  Claude "one-year token" is a static profile every host holds, with no
  owner: what `claude setup-token` makes, minted in-app (T1; aliax-core
  `src/mint.ts`, `src/main/aliax/{staticMint,staticTokens}.ts`) by adding
  `expires_in: 31536000` to the ordinary code exchange or to a refresh_token
  grant; the token response names its account and a token is filed only
  under that account. A Meta key is a key account (`kind: 'key'`, static, no
  owner, synced like a one-year token), added with the Meta section's Add key…
  (AddKeyDialog → `aliax:profiles:addKey` → core's `saveApiKey`) and shown
  under the name he gave it as `LLM_1607…`, or by its own name alone ("Meta
  key …9QzT") when he gave none; a refused key fails a turn as `key_invalid`. "Convert all to one-year tokens" in the Claude Code
  section's menu on the Accounts page converts every account; a grant
  another host refreshes (the box, from an
  earlier handoff) is taken back first over the peer link (`AccountSync.
  takeBack`: the takeOver pull `accounts.setHome` uses, provisional
  landing, `accounts.confirm`, the owner strips) and minted from here, a
  host out of reach leaves the session and the sign-in window to mint, and
  the row names that host when those fail too (never "convert it there");
  tokens inside their last 30 days renew on their
  own through the stored claude.ai session (6 h cadence, row + footer say
  "Sign in to renew" when the session is gone); the box's live sign-in is
  the first static token it got and follows that account's renewals; the
  host that mints a token for the account its CLI is signed in with
  installs that token as its live sign-in (the refresh route rotates the
  grant the CLI holds), and a lapsed live sign-in whose account holds a
  static token is repaired at boot and every six hours
  (`StaticTokens.repairLive`). The "Sign in to Claude" window
  (src/main/aliax/signInWindow.ts) appears once claude.ai has painted,
  closes the moment the code arrives, and a failure is one line in the
  app's sign-in dialog (src/shared/signInWords.ts). With no Claude
  or Codex account on this machine the rail's foot leads with "Sign in to
  Claude" (chrome/SignInRow.tsx), which leaves once a profile arrives
  (docs/LAYOUT.md "First run"). Sign
  in on the Mac; the box never does (docs/box.md "Accounts: sign in on the
  Mac once"). A handoff is
  two-phase under aliax-core's per-profile lock (`src/lock.ts`, shared with
  the token refresh): the receiver saves provisionally and echoes a digest
  of the refresh token, the sender strips only on that echo, then
  `accounts.released` makes the receiver the owner; a takeOver pull holds
  the grant out until `accounts.confirm` (30 s, else the owner keeps it);
  the next sync settles anything a lost message left half done. A peer's
  pushes and pull answers land only on accounts already on file here
  (`applyTransfer(..., 'peer')`); a grant the local CLI is signed in with
  (Claude's Keychain item, Codex's auth.json, Muse Code's auth.json) is never
  handed off; a Muse Code login is static (no refresh grant), so every host
  holds the copy and routes its threads by it ("Muse Code: a harness of its
  own" below). Removals
  follow the owner (`AccountSync.deleteProfile`, behind the `accounts.delete`
  RPC and the Accounts page's `aliax:profiles:delete`): the vault row goes,
  the snapshot rebuilds at once (`AccountsService.rebuildNow`, no debounce),
  and every peer hears, over the links as `accounts.removed` (admin) and to
  sockets that pulled as an `accounts-removed` push; every pull answer also
  carries the sender's whole file (`listed`) and its tombstones. The
  tombstone rule: a host that deletes a profile it refreshes or a static
  token keeps a tombstone (settings row `accounts.tombstones`, 30 days,
  void once a profile of that account is saved there again); a peer deletes
  an access-only copy whose owner is the sender when the sender's list no
  longer has the account, and a static one-year token only when a tombstone
  names it (absence from one host's list proves nothing for a token every
  host holds); never deleted on a peer's word: a profile this host
  refreshes, the one its CLI is signed in with, or a provisional copy (a
  handoff in flight). Routing follows (`chooseAccount` reports `vanished`):
  a thread whose pin or sticky account is no longer known routes
  automatically from its next turn, the project's or workspace's pin for
  that provider is cleared, and one `notice` row (`kind: 'account-gone'`,
  a plain system row, no Continue) says "Account <name> is gone from this
  host; routing automatically from here" with the time; the chip reads
  Auto until the next pick lands. Test
  seams for isolated instances: `TEMP_CODE_ALIAX_DATA_DIR` (own vault,
  key-file mode), `TEMP_CODE_FAKE_PROVIDERS=<origin>` (every provider call
  goes there), `TEMP_CODE_GATEWAY_ROLE=owner` (refresh without the marker),
  `TEMP_CODE_DROP_ANSWERS=method:count` (swallow answers, for a dropped
  response), `CODEX_HOME` (the adapter's auth.json), `ALIAX_CREDENTIAL_BACKEND=file`
  + `CLAUDE_CONFIG_DIR` (the Claude CLI's credentials in a file inside the
  instance's data, never the Keychain), `TEMP_CODE_STATIC_RENEW_FIRST_MS` /
  `_EVERY_MS` (the renewal cadence); proofs are `bun run script:e2e-accounts-sync`
  and `bun run script:e2e-static-tokens`.
- Routing by headroom (src/main/server/{headroom,accountScore}.ts): the
  gateway's response hook records, per account and per host, the
  per-request limit headers every answer carries (Anthropic's
  `anthropic-ratelimit-{requests,tokens,input-tokens,output-tokens}-*` and
  unified status/claim, OpenAI's `x-ratelimit-*`), the answers of the last
  minute (the rate) and every 429/529 with when it lifts (retry-after, else
  the exhausted field's reset, else the unified reset, else 60 s; an
  overloaded answer pauses 30 s), in memory with `<userData>/headroom.json`
  written 5 s after a change and on close so a relaunch is not blind. For an
  auto thread `chooseAccount` scores every known account with room that is
  not out and not inside a cooldown: 0.45 × the least room among the model's
  usage windows, 0.30 × the tightest per-request limit left (an account no
  host has heard from counts as full), 0.15 × live threads against the soft
  cap, 0.10 × the cross-host rate against 30/min, plus 0.15 for Opus on a
  Fable-spent account; the best wins a first spawn, and a sticky thread moves
  only when the best leads its own account by more than 0.10 plus 0.25 ×
  cache warmth (1 right after its last answer, 0 after the prompt cache's
  TTL, an hour: the CLI writes the 1-hour cache, `STICKY.cacheTtlMs`; a
  `fresh` pick keeps only the cache term). Past 100k tokens of context
  (`STICKY.holdTokens`) no lead moves a thread whose last answer is under an
  hour old, on the same account and model (`holdsCache`): a move writes the
  whole context again. A full, throttled or signed-out account is still left
  at once, and Route automatically weighs the accounts as before (`rescore`).
  The last answer is `sessions.last_answer` (time, model, account), written
  with each context reading, so the hold outlives a restart; the row's
  `updated_at` moves with every send and cannot say. A pinned account is
  the route regardless. Picks read the store live; the rows' snapshot
  (`headroom` per provider, the bars on the account chip's menu and the
  Accounts page's Rate bars, reset in their popover) follows at most
  every 5 s. The Accounts page is the one page on the table width (`Page
  width="table"`, 1,152px): from 48rem of its container each account is a
  table line with one column per usage window, its bar over when it resets
  ("Resets 4:15 PM" today, "Resets Thu 9:00 AM" past it, `resetWords`; how
  long until then on hover), the columns shared by the whole page, and an
  account out of room says "Limited" in amber with its reset (`limitOf`);
  under 48rem the columns stack under the name, two to a line in a narrow
  window (docs/LAYOUT.md "The Accounts page"). The rail's foot
  names no account: each provider's row is the pooled share from
  `src/shared/usageMeter.ts` (`meterFor`: the mean room over routable
  accounts, each its tighter of 5h and week) with the next refill, or
  "Limited 3m" while every account is throttled, and its popover lists the
  windows and how many accounts have room; Meta, paid per token, has a row
  only while every key is throttled (Limited and the time, no bar). One Docket's
  status line adds every account up instead (`src/shared/usageSum.ts`,
  one-docket.md) and reads no model at work. Each host pushes
  its own picture to its peers every 30 s and within a second of a 429
  (`accounts.headroom`, admin; the answer carries the peer's), merged under
  the sender's id, so the Mac and the box pick from one picture. Proof:
  `bun run script:e2e-quota-routing` (an in-process server over a fake
  Anthropic: one account throttled, ten turns spread over the other ten).

- **Usage reset recovery** (accounts.ts, headroom.ts, remote/accountSync.ts):
  the Accounts page's Refresh button asks `accounts.refresh`.
  The host forces its own provider sweep and calls `accounts.refreshLocal`
  (admin, no fanout) on every connected peer, then exchanges headroom in both
  directions. A failed host produces one toast with its name and reason;
  other hosts still finish. The five-minute page timer only reloads views.
  The regular host poll uses the same recovery path without a click.
  Core's `onUsageSample` hook supplies timestamped windows through
  `usageSamples.ts`; cached answers and failed polls supply no proof.
  Each host keeps those samples in its own headroom entry and shares them
  over `accounts.headroom`. Newer samples replace stale usage windows in
  the accounts snapshot. A 429's `quotaWindow` names the exhausted window:
  only a later sample with room there, or that window's reset passing after
  the refusal, retires it. A legacy event without a scope requires proof
  for every window of its model. A full or missing report grants nothing.
  Transient 429s, 529 overloads and Meta's request limits keep their cooldowns.
  The 401 out marks stay separate: usage never clears a dead Claude sign-in
  (a Codex mark lifts on its account's own whole usage answer, below).
  The owner retires its own events; other hosts mask older events with the
  proof until that owner's next answer replaces them. Newer empty entries
  beat older snapshots even when the older one holds more events, and a
  peer can never write this host's own entry. Samples persist with headroom,
  so an offline peer catches up at link-up. A later refusal beats older room.
  Pickable changes recheck cap-held threads, including watching threads and
  those whose *other* account recovered. The hold lifts, and the accounts
  push updates the meter and Limited state. The latest failure's Route
  automatically action follows host state. A thread whose turn failed on the
  limit is continued by the host ("Threads resume by themselves" below),
  with what parked for it in the same send; one the host does not resume
  takes the parked report and batch wakes alone. Nothing is replayed: a continue is the same nudge
  the Continue button sends. Muse uses only real observed `usage/changed`
  windows; refresh never runs `muse usage` against a copy. Meta's existing
  key probe has no quota windows and cannot prove a quota refill.
  A scoped cap (Claude's Fable and other per-model weeks, Codex's extra
  caps) after a reset, early or on its clock: aliax-core keeps a scoped cap
  at 0% in both of Anthropic's shapes, and after a fresh poll with windows
  and no note fires `onUsageAnswer` once with every label it read
  (usageSamples.ts `usageAnswers`). The host stores that as its entry's
  `answer: {at, labels}` (headroom.ts `observeAnswer`), shared with the
  samples. The newest answer on any host retires every sample at or before
  it whose label it does not list, on every host: `windows()` skips them,
  `reconcileUsage` adds none back and drops the report's own row, and
  `quotaLifted` lifts a refusal of that window made before the answer,
  whatever its until. An older sample that arrives later still loses: it is
  at or before the answer. One marker, not a tombstone per label, because
  absence is the evidence and the answer already names what it saw. A cache
  hit, a failed poll, a header's lone window or an empty answer fires no
  answer and retires nothing. A Fable still full in a whole answer still
  blocks Fable alone.
  Readers: a window past its reset is spent no more. Routing reads it
  through aliax-core's `liveWindow`; the window through
  src/shared/usageMeter.ts `isLive`, `windowAsOf` (unused, no reset) and
  `drawnWindows` (the bars and popover rows: a non-general label at 0%
  gets none, so the 0% caps core now keeps draw nothing new). The Accounts
  row's bars and popover read the poll's raw percent before; the guard
  src/renderer/src/lib/usageResetGuard.test.ts fails a renderer file that
  reads a window's use without the rule.
  Tests: accounts.recovery.test.ts, accounts.scopedReset.test.ts,
  headroom.test.ts, remote/accountSync.headroom.test.ts,
  sessions-limits.test.ts, usageMeter.test.ts and the Accounts page and
  FailureCard jsdom tests.

- **Codex buckets, a refused model and long turns** (aliax-core
  limits/codexBuckets.ts, gateway/limits.ts, adapters/codex.ts;
  src/shared/codexBuckets.ts; since 2026-12-11, for GPT-6.3 Astra). Codex
  meters usage in buckets, each with a `limit_id`.
  - **Only the `codex` bucket is the account's.** A snapshot is read whole
    and by its `limitId` (`codexSnapshotToWindows`): the `codex` bucket, or
    one with no id, is the account's `5h` and `week` by window length; any
    other bucket is a model's own and goes under `<key>:<span>`, where the
    key is the bucket's name, else its id, folded to lowercase words joined
    by `-` ("GPT-6.3-Astra", `gpt_6_3_astra` and `gpt-6.3-astra` are all
    `gpt-6-3-astra`) and the span is the window's length (`5h`, `week`,
    `15m`; never `0h`). `account/rateLimits/read`'s `rateLimitsByLimitId`
    is read the same way. The driver hands `observeCodexSnapshot` the
    payload whole. A 6.3-only update never moves the account's bars. A
    bucket with no window (the `premium` one seen live, credits only) files
    nothing.
  - **A model spends its own bucket and no other model sees it.**
    `tiersFor('codex', model)` is `5h`, `week` and the labels of the model's
    own buckets (`codexScopedLabels`: `<key>:5h`, `<key>:week`,
    `<key>:gate`, known from the model's id alone; a label no report lists
    is room). What an id cannot say is learned in the process that saw it:
    the name behind an opaque id, a bucket under another name (from a
    snapshot's `normalModelSlug`, or the model a 429 refused), a span
    beyond the usual two. So `chooseAccount`, `pickNext`, `roomRead` and
    `opensAt` judge a GPT-6.3 Astra thread by its bucket, and a Sol thread
    on the same account not at all. On the meter a bucket is a scoped cap:
    it never moves the pooled share, earns a bar once spent, and reads
    "GPT-6.3 Astra week" (`windowName`).
  - **A 429 names the bucket it charged.** `classify429` reads Codex's
    headers by the rule Codex words its own refusal with:
    `x-codex-active-limit` names the bucket, and the limit is a model's own
    only when that bucket carries a name (`x-<id>-limit-name`) other than
    the account's. Then the window is `{model: '<key>:<span>'}` and only
    that label is charged; a nameless bucket, the `codex` bucket and no
    header at all are the account's `5h` or `weekly` by
    `limit_window_minutes`. The text "usage limit for <name>" names the
    model too (`{model: '<key>'}`). The limits log keeps `x-codex-*` and
    each bucket's own headers (`KEPT_HEADERS`, `CODEX_LIMIT_HEADER`), never
    one that names an account. A window a 429 charged on a bucket the usage
    poll does not list is not retired by that poll's answer (headroom.ts
    `leftOutIsGone`): it lifts by its own reset, and the first answer after
    that reset vouches for it.
  - **The usage poll.** Extra buckets (`additional_rate_limits`) are keyed
    the same way, so two buckets of two names stay two rows and a bucket's
    two windows two labels. `model_usage[slug].available === false` is a
    full `<slug key>:gate` window until its `available_at`: it blocks that
    model alone, and is never drawn as a bar. A 401, or a 403 the API
    itself wrote, is `expired: true`, after the active account's live token
    had the last word; a 403 from the edge in front of the API (a challenge
    page) says nothing of the sign-in.
  - **The stop's true window.** Codex words every spent window alike
    ("You've hit your usage limit"), and the text rule can only guess `5h`.
    For Codex the gateway's window wins (`stopLimitOf`), and a stop only
    the words named takes the window the picture holds full on its account
    (`limitNow` through `spentWindow`), at the failure and at every
    restamp. A Pro plan's weekly stop reads "Weekly usage is out", and a
    bucket's "GPT-6.3 Astra is out" (`limitName`).
  - **Entitlement is not quota.** A Codex 400 `model_not_found` or
    `model_not_in_accessible_catalog` (the account's plan lacks the model,
    or the rollout has not reached it: openai/codex #67287) charges no
    window, starts no cooldown and no limit resume. Core reads the 400's
    small body and tells the host through `pickNext` with `entitlement`
    set; the host notes the refusal, keeps "this account was refused this
    model" for an hour (`UNSERVED_MS`; a rollout flaps) and answers with an
    account it knows serves the model (it answered a request for it within
    a day, `SERVED_MS`) and has room, else null (`pickServing`). Only an
    unpinned thread moves there and the same bytes replay; a pin is never
    moved, and unscoped traffic never moves the global pin. The next picks
    leave a refused account out for that model alone (`routeFor`,
    `pickNext`, `roomElsewhere`). The failure is `model_not_on_plan`: "GPT-6.3
    Astra is not open to <account>", with the account's plan in its cause;
    the card offers Route automatically while another account could take
    the model, else Continue on another model.
  - **A dead sign-in.** A Codex 401 marks the account out until its own
    usage read answers whole (`observeFreshAnswer`) or a request of its own
    is answered: the read is asked at the mark and every `READ_ASK_MS`
    while it holds, and a refused read reports the sign-in expired, which
    keeps it out with no mark. With no word at all for an hour
    (`OUT_UNPROBED_MS`) one request may try it. Claude's mark still lapses
    after ten minutes: its poll cannot speak for its requests.
  - **A refused Codex sign-in renews itself** (aliax-core adapters/codex.ts
    `activeRefused`, `Hooks.renewLive`; src/main/server/codexRenew.ts; since
    2026-12-11). OpenAI may refuse an access token days before its own
    expiry: a change of plan did, with a 401 `token_expired` on the usage
    read. Before the account is called expired:
    - **The account the host's CLI is signed in to.** The CLI owns that
      grant's rotation, so Docket never presents its refresh token. The
      read tries the live auth.json (it may be past the stored copy), then
      asks the host to have its Codex CLI renew: a short-lived
      `codex app-server` on the person's own Codex home, `initialize`, then
      `account/read {refreshToken: true}`. No thread, no turn, no model
      request; a lowered child, ended as it answers or after 30 s
      (`CODEX_RENEW_TIMEOUT_MS`). The read then takes the renewed live
      token, and the stored copy follows by the guarded recapture
      (`liveChanged`), so the gateway's next request carries it. One
      renewal in flight per account and one per ten minutes
      (`RENEW_FLOOR_MS`); a CLI that is missing, signed out or refused
      leaves the account expired, as before. The same read is the one a
      401's mark asks for, so a refused request recovers the same way.
    - **A stored account** (not the CLI's). A 401 that says `token_expired`
      is refreshed once through the usual refresher (refresh.ts: this
      host's own grant, or its owner's word for a copy), even before the
      token's own expiry, once per floor. A refusal that names no such code
      before the token's expiry is still "login revoked": no refresh token
      is presented there. A standby waits for the owner and is not called
      dead.
    Before this the account could not recover by itself: it read expired
    and full, so no Codex turn started, and only a turn made the CLI renew.
  - **The plan line.** `CODEX_PLANS` names every plan type Codex knows (the
    app-server's `PlanType`, 0.177.1), with a price only where OpenAI
    publishes one for that type: Free, Go $8, Plus $20, Pro 200 (`pro`,
    $200), Pro 500 (`promax`, $500); `prolite` reads "Pro 100" with no
    price until it is seen live. The plan a live read names wins over the
    id_token's claim: the usage answer's `plan_type`, and the app-server's
    `planType` on the account's own bucket (`observeCodexSnapshot` →
    `observeCodexPlan`). The claim can be weeks stale, so a plan is
    `lapsed` (the UI's "ended") only when the claim was checked at or after
    its period's end (`chatgpt_subscription_last_checked >=
    chatgpt_subscription_active_until`); a period that ended with no check
    since reads active with no renewal date (`planFromAuth`).
  - **A day-long stream.** `POST …/codex/responses` has no total deadline,
    and its header wait and body-idle deadline are at least 300 s
    (`isCodexStream`, `CODEX_STREAM_HEADERS_MS`, `CODEX_STREAM_IDLE_MS`):
    Codex has its own stream idle timeout and reconnect, and a gateway
    deadline shorter than it cut healthy streams at 600 s.
  - **A long upload.** A Codex history full of pictures is 4 to 50 MB as
    sent, and the 300 s once covered the upload too: on a slow line Codex
    was cut while its bytes still left, and it sends a cut call again up to
    30 times. A turn's send of 4 MB and more (`LONG_UPLOAD_BYTES`) goes by
    Electron's `net.request` (longUpload.ts, the steps of its own
    `net.fetch`), which counts the bytes the socket has taken: read once a
    second, each growth starts the 300 s again, and an upload that stands
    still is cut as before. In the log `left=` is then the last growth
    read. Smaller sends stay on `net.fetch`, and
    `TEMP_CODE_LONG_UPLOADS=0` puts all of them there.
  - **Not verified live** (the one Codex account is out until Mon Dec 14
    10:04 PM Central, and there is no second account): whether GPT-6.3
    Astra has a bucket of its own and what its id and name are; the
    `x-codex-*` header names on a real 6.3 refusal (they come from the
    binary's strings); the 400's exact body; an account move mid-thread.
  - **The phone** reads the same rules (ios/TempCodeClient
    `Client/CodexBuckets.swift`; `Accounts` tiers a Codex model's bucket
    labels and `HeadroomLook` draws no bar for a `:gate` bucket;
    `LimitResume.staleAt`; `LimitStrip` reads `resume.until`;
    `FailureActions` offers `model_not_on_plan`'s presses), with the TS
    cases as Swift tests.
  Tests: aliax-core test/codex-buckets.test.ts; gatewayObserve.test.ts,
  accountRouting.test.ts, headroom.test.ts, accounts.test.ts,
  failureKind.test.ts, upstream.test.ts, sessions-codex-limits.test.ts,
  src/shared/codexBuckets.test.ts; the renewal and the plan line in
  aliax-core test/codex-plan-renew.test.ts and codexRenew.test.ts.

- **Limits read right** (round seven, 2026-12-19; the replay is
  sessions-limits-dec18.test.ts). Measured over 30 days: 294 limit stops on 195
  threads stood about 270 thread-hours, 118 never ran again.
  - *The window comes from the reset.* A refusal's words often name only a
    reset ("try again at Dec 14th, 2026 11:04 PM"); `resetNamed`
    (src/main/server/limitReset.ts) reads Codex's, Muse's and Antigravity's
    recorded forms, and `windowByReset` files a guessed `5h`, or no window,
    as `weekly` when that reset is more than five hours off. A named window
    (week, a model's cap, credits, per-minute) stands. The stop carries that
    reset when the picture has none (`classifyFailure`).
  - *An account Codex could not set up is no limit.* `account_setup`
    (failureKind.ts `ACCOUNT_SETUP`, ahead of every limit and 401 rule):
    "selected workspace missing from routing discovery" and its siblings. No
    window, no reset. The account leaves routing (accounts.ts `markBroken`,
    `BROKEN_RETRY_MS` 30 min, lifted at once by an answered request) and the
    first fault writes one notice row naming the account and the fix
    (`accountSetupFix`); the stop is `setup` and resumes on another account
    with room. The 2026-11-29 "workspace routing discovery failed/timed out"
    rows stay `network`.
  - *Why Dec 18 read as a weekly limit, and the two fixes.* (1) Each Codex
    boot's `account/rateLimits/read` goes out under the computer's own Codex
    sign-in, but was filed under the thread's routed account: the box's
    sign-in was the full account, so the other read 100% with the full one's
    reset for a minute at each boot (read by hand in the box's stats.db; a
    headless host has since stopped writing one, as only the Stats page reads
    it: aliax.ts, aliaxPages.ts). It is now filed only where
    the two are one (codex.ts `ownReadIsOf`, the sign-in from
    codexTiers.ts `codexOwnAccount`). (2) Core asks the `pickNext` hook both
    after a provider's 429 and before a send its cached report holds full;
    index.ts noted both as a 429 for the thread, so the next error took that
    window and reset. Only a 429 the account sent in the last 5 s is noted
    now (`providerRefused`). (3) The cause of the error itself: Codex 0.177.1
    checks that the workspace it is signed in to is in
    `/api/codex/accounts/check`, which lists only the routed account. The
    gateway names the selected account in that answer
    (src/main/server/gatewayDiscovery.ts, gatewayCore.ts
    `DiscoveryResponse`); no other request changes.
  - *Told at the stop.* With no account of its provider left for the model,
    `noRoomLine` (sessions.ts, words in shared/limitResume.ts) is one line:
    "GPT-6.3 Astra has no room on any ChatGPT account until Mon 5:47 PM. The
    app resumes it then by itself. To go on sooner, use another model
    (list_limits lists what has room now)." The thread holds it for its next
    turn; the parent or master gets it as the settle's report at once
    (orchestration.ts `notifyParentOfSettle`), and `wait_for_agent` gives it
    as the note. The app picks no model. `list_limits` (orchestrator tool and
    bridge, `app.listLimits`) answers routing's picture with no poll:
    limited models with when they are back, available ones, accounts out and
    why.
  - *A resume that does not go in tries the next account.* The account a
    try put the thread on and whose nudge never went in is avoided by the
    next (`resumeAvoid`, `roomRead`/`vouchedAccount` `avoid`). The night's
    cap counts nudges that went in (`triesCounted`); past the third, tries
    are an hour apart (`RESUME_BACKOFF_MS[3]`). A give-up says when room
    returns (`roomReturnsWords`).
  - *A model's room says what routing says.* Each picture carries
    `ProviderAccounts.routing` (accounts.ts `withVerdicts`): the models
    judged, and per account `out` or the models with no room, by `eligible`.
    `modelMeter` reads `limited` from it (`closedFor`); an older host or an
    unjudged model falls back to the bars. A usage poll's throttle closes nothing, so
    where routing judged the model `modelMeter` reads the windows, not zero.
    Its readers are the Reviews page (lib/reviewBook.ts), the model tests
    (modelTests/room.ts) and `model_card` (src/shared/modelsNow.ts); One
    Docket's status line drew a line per model from it until 2026-12-24.
    A thread's row names the account its last request went out on, side calls
    on other models included, so it is no guide to a model's room.
  - *Spent Claude credits do not close an account.* A Claude `Credits`
    window is the extra-usage balance; core counted it full as no room for
    every model, so an account at Fable 0% took no thread from 12-12 while
    11 of 14 others had Fable spent (it served 43 threads on 11-29 with
    Credits at 100%). Routing judges a Claude report without it
    (accountRouting.ts `planReport`: eligibility, the picks, the failover
    poll, the gateway's pre-send check, `opensRead`, `spentWindow`).
- **Threads resume by themselves** (src/main/server/limitResume.ts, the rule
  in src/shared/limitResume.ts, the hooks in sessions.ts; since 2026-12-06).
  A failure the host can fix by asking again is a stop on its books
  (`limit_stops`, written when the error row lands, never for a person's
  Stop): `limit` for a spent usage window (`rate_limited` with a window,
  `quota`), `cut` for a turn the provider cut (`network`,
  `harness_crashed`, a transient or unnamed rate limit). `stopWhyOf` is the
  list; `unknown`, `turn_ended`, a dead sign-in, a model the account was
  refused (`model_not_on_plan`) and the context kinds are
  never resumed. The window is the harness's, else the one the gateway
  classified from the 429 it saw (`GatewayRefusal.limit`); for Codex the
  gateway's comes first (`stopLimitOf`); a text limit's
  failover charges the account the refusal was classified on (the
  gateway's, when it saw it), the row's only as the fallback, so one
  refusal charges one account. A harness that dies in an open turn with no
  error (found by the liveness sweep) is written as a `harness_crashed`
  cut, never under his Stop nor over a failure already on file; a row
  still `running` over a failure the resumer owns is settled idle at boot
  (`resetStaleStatuses`). A thread `stopped` by the sweep is at rest: its
  continue boots a fresh harness. Every 30 s, and
  at once when the accounts' room moves (`refreshAccounts`), a limited turn
  settles or a cap hold lifts, `decideResume` judges each stop:
  - a `limit` continues once the thread's model has **room the host can
    vouch for** (`AccountsService.roomRead`): the account the next turn
    will spend from (the fresh pick, as Route automatically makes it;
    Muse, which no gateway moves, opens the route's own account, so a
    pinned Muse thread waits for its pin, and its row stays on it) must
    show room by a read
    from the provider made after the stop and after the reset of every full
    window that only the clock lifted, for every window the model needs and
    the very one that stopped it (credits for a quota stop: only an answer
    that names the balance reads it, and an answer about other windows
    neither reads it nor retires its refusal; no usage endpoint reports a
    balance, so a credit stop can never be vouched for and is given up at
    once as `blind`, below) (`HeadroomStore.readOf`: any host's newest
    whole poll answer, or a fresh sample of that window, a live sign-in's
    read with no vault included; Muse's come only from a running Muse session's own
    `usage/changed`). **The account checked is the account charged.** When
    the best pick is unread since the stop but a lower account with room
    was read since, the resume takes that one (`vouchedAccount`). It holds
    the route it vouched for, the account and its vault service as one
    value (`HeldRoute`, so a Meta key stays among the Meta keys, a pin's
    too), with `holdRoute` from the spawn until the turn
    it starts settles (`heldRoutes`): the spawn takes it, and the gateway,
    which asks the app before every request of a thread
    (`AccountsService.substitute`, with the thread), is answered that
    account every time, even when its own route for the thread is the
    same, and makes it the request's pin, so every request of the turn
    goes out under it. That is the request's one account decision until
    the provider itself refuses it: the gateway's check of its own cached
    report before sending does not see one for the chosen account, so an
    older copy that still has it full cannot pick another. The last check
    before a resume's or a press's nudge (`routeStill`) is of that held
    account itself (`holdOpen`), for Resume all as for Resume as Opus: if
    it no longer qualifies, nothing is sent and the stop stays. A pin is
    treated as any account: the held account wins over the pin the URL
    names, open or not, and over a route the gateway kept for the thread.
    The gateway's own process asks main only about the threads on the held
    list, on the held service (`heldThreads`). The list is never part of
    the accounts snapshot an update replaces: it goes with the out marks,
    read right before each post, a child's start included. The gateway
    sends the account of every scoped answer but a 401, and nothing before
    a request is answered; the registry, which owns the row, compares it
    with the row (`setAccount`). Once the harness takes the nudge, the
    held account is the turn's first request's whatever the picture says of
    it before that request goes (`freezeHold`): only the provider's own
    refusal moves it. After that request the hold ends the first time its
    account is refused, or the picture has it out or full: the gateway's
    usual pick, with its forced poll, then moves the turn on (`pickNext`),
    and no try is spent on it. The strip's presses hold it the same way. A failed,
    empty or throttled poll, an old report under the cap, a missing report
    and a bare clock crossing are unknown, and unknown waits: the host then
    asks for that read itself (that one account polled, which keeps to its
    own Retry-After, then a rebuild; never the sweep, which one account's
    429 cuts off), at most once per
    10 minutes per account however many stops wait on it (`READ_ASK_MS`),
    and so does a stop whose account holds a full window with no reset.
    **On a standby** (Aliax owns the gateway) this is weaker, and the app
    cannot make it more: the pinned aliax-core forwards a forced read as
    the whole service's sweep to Aliax (`forwardedUsage`: the service
    alone, the account dropped), so one account's 429 can still cut the
    read off, and the answer comes back as cached reports that fire no
    `onUsageAnswer` here, so it files no evidence. The host asks one such
    read per service per 10 minutes, not one per waiting account; a stop on
    a standby resumes only on evidence from this host's own gateway traffic
    or a peer. To close it the package must forward the account (a
    single-account `usageOf` on the owner, keeping that account's own
    Retry-After) and return whether the answer was a fresh, whole read, so
    the standby can file it.
    Muse is the one exception: nobody can ask it, and a stop on its login
    leaves no session running to report, so the passing of the reset its
    own refusal named vouches for it (a wrong guess costs one try, and the
    next refusal files the window again). A Muse stop no login it could use
    has a way back for (a known reset, room now, or a session of its own
    running on it; a pin counts its one login, an unpinned thread every
    login), and every credit stop, can never be vouched for: the host gives
    it up at once (`blind`), its row says
    "Nothing can tell this computer when the usage is back, so it waits
    for you: Continue goes on", and the strip counts it stopped for him. The
    same verdict feeds the strip's `room` and both presses, and is asked
    again right before a resume delivers, on the route the nudge will take
    (the row's account while it has room, `roomRead`'s `sticky`); a cut turn
    keeps to its clock alone. A `cut`
    continues on a clock, 1 min, then 10 min, then an hour after the stop
    (`CUT_BACKOFF_MS`, so a link down for a quarter of an hour does not
    spend the night's three), and never before the account's cooldown
    lifts. A limit's second and third resumes of a night wait 2 min, then
    10 min (`RESUME_BACKOFF_MS`). Each wait runs from the stop or from the
    last counted try (`limit_stops.tried_at`, written in the same
    transaction that charges the try, so a restart before the try ends
    still waits from it), whichever is later, so a host that wakes late
    still spaces the rest;
    the stale limit (`staleAt`) runs from the stop. His Stop while a driver prepares
    the nudge wins in each harness: Claude (its skills reload, slash
    expansion), Codex (its first-turn wait for its servers) and Muse (its
    skill lookup) ask `SendOpts.still` right before they hand the input
    off. A Codex host send waits for the app-server to take the turn: a
    start it refuses is no delivery, so the reports stay parked and the try
    counts as not gone in.
    **Why the box's reads ran hours old** (8 of 14 accounts 1.5 to 5.4
    hours old on 2026-12-06), by the code; which of these hit that day the
    records do not prove. A read is skipped or ages without an error in
    several places: the poll runs only while Aliax does not own the gateway,
    and behind a quiet loop (`whenLoopIdle`), so a busy host defers it;
    aliax-core's sweep reads one account at a time, and once one answers
    429 with a Retry-After the rest of that sweep serve their cache; a poll
    that fails any other way keeps the last windows and dates the cache
    now, so it is not tried again for a TTL and fires no sample; a one-year
    token the usage endpoint refuses by scope reads no windows at all, so
    such an account's windows come only from its own traffic's headers and
    from peers; and the reset timer (`armReset`) arms only for a full window
    with a known reset. The vouched room reads past all of it: it does not
    trust a read's age but asks for its own read of the very account it
    waits on (that account alone, past a sweep another account's 429 cut
    off), takes any host's answer, and an ask nothing answers leaves
    the stop waiting (the strip offers no press), never resuming it on the
    old figure. Sol's round-1 lead was right and Opus's was not: a reset
    the clock alone passed counted as room (sessions-limit-vouch.test.ts
    fails on the code before the fix).
  - **Back on Fable** (src/shared/fableReturn.ts the rule and the words, `fableReturnOf`, `recordFall` and
    `fallsFree` in sessions.ts, the `fable_falls` table). The nudge that moves a Fable thread to Opus 5.6 (the host's
    fallback, his Resume as Opus press, or his word taking that nudge's Opus while it boots) records the Fable it
    had, when it fell, and the reset of the stop behind it. At the next turn a message starts (idle, stopped or in
    error: never inside a turn, never a watching thread, whose background command a new harness would end, never a
    host nudge), the thread goes back to that Fable at the effort and context it has, when his switch is on, the
    row is still on Opus 5.6 and Fable has room the host can vouch for on an account the thread may use (`roomRead`
    with its pin, by a read after the fall and after the reset Fable's refusal named; unknown is no, and the read
    it asks for serves the next turn: one read per account in `READ_ASK_MS`, 10 minutes, so a thread goes back
    within about that of the reset). The
    return's model rides that turn's settings alone, never the message's stored options. Its row says "Back on
    Fable 5.2". A model he names, with a message or in the picker (`tune`), the one it is on included, is his: the
    record goes, and nothing moves the thread back. A thread started on Opus has no record.
    **A return never costs the night.** A Fable stop inside a night (12 h) of a return is free (`fallsFree`, the
    resumer's `free`): the cap never refuses it, and its charge is taken back once its nudge goes in
    (`forgiveLimitResume`). Its row says "Resumed on Opus 5.6 after Fable ran out again; it stays on Opus for at
    least 12 hours", and it does: the next return waits out the night, or the stop's reset when that is later
    (`returnDueAt`). So a night holds one return at most, and a thread that went back never gives up where staying
    on Opus would have gone on. With the fallback off nothing falls, so nothing returns; with the resume switch off
    a Fable stop waits for its reset as before. The record rides a move (move module `fable-return`; an older host
    refuses the move by name). Once per computer, after the launch settles (`seedFableFalls`,
    src/main/server/fableReturn.ts, the setting `limits.fableReturn.seeded`; it reads only threads changed in its
    lookback), a thread still on Opus 5.6 whose row says "Resumed on Opus 5.6 after Fable ran out" within 48 hours
    gets a record for Fable 5.2: the falls of 2026-12-19 (29 threads on the box's records), before falls were
    recorded. The hello's `limits.fableReturn` feature (capabilities.ts) tells Settings to draw the row's loading
    bone. Tests: src/shared/fableReturn.test.ts, sessions-fable-return.test.ts. Proof:
    `bun scripts/e2e-fable-return.ts` after a build (about 25 minutes: it waits out the read twice).
  - **An Antigravity thread counts its own account alone.** No gateway
    moves its request, so its own row's room is the whole answer, read
    from agy's own usage and never vouched as above; its Google account
    moves only by his pick, or by "Switch Google accounts when Antigravity
    runs out" for an unpinned thread (antigravity.md "Holding and switching").
  - **Fable falls back to Opus 5.6.** A `limit` stop of a `claude-fable-*`
    thread with no room, on a computer whose fallback switch is on, while
    Opus 5.6 has room on some account: the thread's model becomes
    `claude-opus-5-6` at the effort and context it had once its nudge is in, and it continues;
    its one notice row says "Resumed on Opus 5.6 after Fable ran out, 1 of
    3 in 12 hours". Until 2026-12-21 it fell to Opus 5.5; a thread still there
    counts as fallen (`isFallbackModel`) and goes back the same way. It goes back by itself only through "Back on Fable" below. The fallback has its
    own switch and goes with the resume switch off; it counts against the
    same cap. It is held to the press's standard (`resumeStops`): the
    same per-thread claim (`holdingNudge`); the model it had, the switch
    and room read again right before the row changes and before the nudge
    (Opus 5.6 still with room, Fable still without). The move belongs to
    the nudge: the Opus harness boots for that one send (`continueRun`'s
    `model`, a spawn override in `handleFor`), and the row says Opus 5.6
    only in the step that marks the nudge in. A nudge that never goes in
    leaves the row as it was, Fable with its stop on its owner's books: a
    failed Opus boot writes nothing to the row, and there is nothing to undo,
    live or at boot. His word while that harness boots or the nudge
    prepares, naming no model, takes its model while the nudge's claim
    stands (`lent`), so Opus stays his turn's; that model and his row reach
    disk in one step. Any other turn that finds a boot in flight on another
    model than its own puts it down and boots its own; a host nudge never
    puts a boot down, it joins it and stands down if the model is not its own,
    and it yields to a harness of another model already up or booting before
    it lends its model to anyone. A host send says running only
    once its text is in (`SendOpts.still`), so a stand-down leaves the row
    as it was. Pause and Resume read one record per paused row
    (`pause_records`), written once: cut, the row was live; or not, it stood
    for its tree (a root at rest, or a tree whose only work is a host nudge
    on its way), with the status the Pause found. A second Pause on a
    paused row changes nothing, a restart keeps the record, and his Resume
    sends `<continue-paused-run>` only to a cut row; any other goes back as
    the Pause found it, with nothing sent, its stop to its path by room. A
    Resume reads every thread's halt count once, as he presses (Resume all,
    a master's and its batch's): his Pause or Stop since then ends it for
    every row it has not reached, and a master's cascade goes on only if
    the master's own Resume did. A thread whose continue is in flight is
    busy: the scheduler never reclaims its harness (`reclaimIdle`), and its
    tree counts it as live work (`treeHasLiveWork`, pushed as the continue
    takes the thread and lets it go), so every Pause all, row menu and count
    takes it; a subagent's menu reads its root's published flags
    (`treeFactsOf`), never its own copy, which can be a push behind. A failed
    Opus boot writes nothing to the row unless his word took its model; then it
    says why as any boot does, the row goes back to the model it had and
    his message waits in the queue. On the host's own path the night's
    give-up adds, as its own sentence, why the last try's Opus boot failed (`bootRefusals`, cleared as each try is charged and when its boot comes up; kept for
    this host's life, so a restart before the give-up loses it, and a send
    the harness refused is not one). What a pause held goes at his Resume and
    at his Stop's own entries (`releaseHeld` from `resumeTree`, `stopRun`,
    `stopSubtree`; never from the teardown Archive and Delete share): each row of the tree at rest (idle, watching, error,
    stopped) and unpaused lets its queue go, as a stopped turn's queued
    words do; a row the scheduler holds (`queued`: the running cap,
    `after`) is never one of them. The row's "Resumed" notice is written only
    once the harness accepted the nudge. His Stop while a driver prepares
    the nudge (Claude's skills reload, slash expansion) wins: the host's
    own sends carry their check to the driver's point of enqueue
    (`SendOpts.still`), and one that stands down sends nothing
    (`SendStoodDown`). Each thread of a tree is nudged
    with its own reason: a cut sibling never hears it moved to Opus.
  - **Three host resumes a night for each thread** (`RESUME_CAP`, a
    rolling 12 hours, `limit_resumes`), whatever made them: a reset, a
    switch of account, a cut turn, the fallback. A resume claims its root,
    for order, and is charged to each thread it tried (`session_id`), so a
    child that spent three leaves a sibling its own; a row from before
    tries were per thread counts for every thread of its root. The fourth is refused: the
    failure's `resume` reads `spent`, one notice row says "Stopped again
    after 3 resumes in 12 hours, waiting for you", and the parent or master
    gets the report the host had held back, worded by what happened
    (`gaveUpReport`, from the stamp's `why` and `sent`: why it gave up, the
    tries, and "resumed" only of a nudge the harness took,
    `limit_resumes.sent`; never a day's wait for a stop given up at once). **His word starts
    the count over** (`heard`, `limit_heard`): his message that the host
    took (not one `turnRefusalOf` or the thread's fence refused:
    `runSettingsRefusal` is asked first), or his own Continue or strip
    press, restarts the night for the thread he wrote to or pressed and
    every thread under it, never for a sibling; a stop of theirs the host
    had given up on is owed again. The count for a thread is its own tries
    since the later of twelve hours ago and his last word to it or a thread
    above it (a subagent started after that word shares it). Why not a hard cap: the rule is per night, and his
    message means the night as the rule means it (he is away, the threads
    are on their own) is over; a thread he touched at 11 PM that hits a
    limit at 2 AM would otherwise sit all night. His accepted message also
    makes that thread's stop his, so a host resume claimed before it sends
    nothing after it.
  - never: a thread he stopped or a tree he paused (`halted`, from
    `interrupt`, `stopTree` and `pauseTree`: the row stays, marked his,
    while the failure shows, so the reports parked for it wait for his own
    message and neither a later report, room coming back nor a restart
    wakes it; a pause's mark is its own, with what it found (`told` 3, 4,
    5: owed, given up, owed nothing), and his Resume of the tree puts back
    just that, `unpaused`: owed again, given up as before with nothing told
    twice, or told to its parent once only where the pause held the report
    back; a Stop after the pause keeps it his), a thread frozen for a move to another host, an archived one, one whose
    turn went on or that anyone continued (the failure no longer shows), a
    stop older than 24 hours ("Stopped more than a day ago, waiting for
    you"; a limit stop whose row shows a reset no more than eight days
    from the stop, `RESUME_LONGEST_MS`, waits to that reset and a night
    past it instead, `staleAt`: a weekly window that stops a run on Friday
    resumes it Monday night), a limit on a provider with no accounts on file, and anything
    but the fallback while the computer's resume switch is off.
  Every host resume goes out through one door, `resumeTree`: the root is
  claimed while its resume runs, each stop is judged again at that moment,
  and the resume is counted before a harness boots. The claim is for the
  very stop it found (`still`: the row's identity, the failure still
  showing and the computer's switch still on), asked before the model
  moves, before the harness boots, before the nudge and before the old
  card is settled, so a Stop, a pause, an archive, his own message, any
  explicit Continue (`continueRun` without `only` marks the stops it
  covers his; only his own press starts the count over, `tookOver`), a
  switch turned off, or a newer failure that came meanwhile wins and that
  thread gets nothing more from the resume, and keeps its stop when the
  resume passed it by (`resume` answers the threads it nudged). The failover's own continue is gone: a
  switch of account now only moves the thread, and the resumer continues
  it. A resume is `continueRun` with `only` the stops whose time has come:
  the same `<continue-run>` nudge the Continue button sends, to those
  threads and no other (never a sibling still on its clock, never a root
  that did not fail; a resumed subagent's settle wakes its parent as any
  settle does). Trees resume three at a time with half a second between
  (`RESUME_WIDTH`, `RESUME_GAP_MS`). Each resume writes one notice row
  (`kind: 'limit'`, the words `resumedWords`), written once its harness
  accepted the nudge: "Resumed after a usage limit, 2 of 3 in 12 hours",
  or "after a dropped turn".
  **No wake storm.** Reports and batch wakes for a thread the host owes a
  resume stay parked (`holds`, read by `drainReports`) and ride in the one
  continue, so a master whose model was out wakes once with all of them.
  A thread whose night is spent keeps them parked for his own message,
  which carries them. Parked reports are on disk (`parked_reports`) from
  the moment they park until the send that carries them is out (a send
  claims them, `claimedReports`, and `sentReports` takes off the disk the
  ones that send carried once the harness has the message, even when the
  registry closes meanwhile; a send that fails puts its own back; a report
  drain reads his Stop, a pause and the holds again after each wait, before
  the boot and at both sends, and puts back what it took), so
  a restart loses none, however long his message waits for a harness; both resume
  tables are too, and at boot the cap holds are rebuilt from them. Reports
  carried over for a thread at rest that nothing holds go in at boot;
  never for one whose last turn failed or was stopped, or one the boot
  resumer is about to bring back. At boot a thread has one owner: the
  boot resumer claims its threads first (the server holds the limit
  resumer until then, `hold`, so an accounts push at boot starts no look;
  `resumePending`, filled before
  the limit resumer starts) and passes over one with a stop on the books
  (`limitOwned`), and the limit resumer waits until it has; so a capped
  watching master gets one nudge, under the cap, not one per restart.
  A Claude or Codex thread cut mid-turn whose model has no room on any
  account it may use is not booted into a refusal: it becomes the limit
  stop that request would have made (`bootLimitStop`, the row
  `BOOT_NO_ROOM_ROW`), and its resume's nudge says the host restarted too.
  **A child the host will resume wakes no one.** `notifyParentOfSettle`
  sends no report, `wait_for_agent` adds a note to leave it, a batch does
  not tell its master of the block (`resumesItself`; for a far thread, the
  `resumes` its own host's read carries, `stateOf` in
  remote/crossHostThreads.ts, which the owner's batch also counts as not
  done), and a far owner gets no `crossHost.settled`, until the host gives
  up or the switch goes off (`onResumeEnded`): then it is told, a watching
  child too, and a give-up made at the failure itself (its night already
  spent, `ResumerHost.ended`), as a give-up (`gaveUp` on
  `crossHost.settled`: a stable stop id, the failure's summary, the tries,
  why, how many went in; for a Work thread a code thread started across a
  link, its status alone, the failure's words left out as its reply is),
  which is the one settle for its stop, before its owner takes it and
  after (`crossHost.gaveUpSent`: no plain settle follows for that stop);
  the owner applies it before it answers (the record no longer `resumes`)
  and tells the parent each stop's give-up once, by its stop id, even when
  a newer read already holds the state, as long as that read is of the
  same stop (a full read names the stop it is on, `CrossHostThreadState.stop`,
  null for none; a give-up about a stop the thread has left is over); the
  word is kept on disk (`crossHost.gaveUp.<id>`) and tried again every
  30 s until the owner has it, dropped when a newer stop replaced it or
  the thread is owed a resume again, and not tried again when the owner
  can never take it (no such method there, a host no longer linked); a
  settle report now names a failed turn's summary. A far host out of reach
  is said to the master whatever its last read claimed.
  **A move takes the stop with it** (limitMove.ts, a move module): the
  stop, the tree's tries of the night and his last word ride to the
  destination, and the source keeps none. **The stop lands his**: across a
  move the host cannot see his Stop through to the thread's new home (a
  Stop pressed on the old host's view, a one-way pull, an older receiver),
  so the destination never resumes a moved thread by itself; its row says
  "Moved here while stopped, so it is not resumed by itself: Continue goes
  on". A host that cannot keep them refuses the
  move by name ("this host cannot take the thread's usage-limit rows").
  The move's freeze and the resumer's claim exclude each other: a frozen
  thread is claimed by no resume, and a move waits while a resume or any
  continue holds the thread (`moveBlocker`). His Stop or Pause during the
  transfer is never refused: the mover notes his halts when the thread is
  frozen, before anything is copied (`haltCount`), and looks again before
  the source becomes a tombstone; if he stopped or paused it meanwhile,
  nothing is released there and the thread stays here as he left it ("it
  was stopped while it moved, so it stays here, stopped"). A Stop that
  reaches the source once it is a tombstone is answered and sends nothing
  on: the landing is his anyway. (Round 3 forwarded it; a resent Stop could
  land on his later turn there and lost a subtree's scope, so that path is
  gone.)
  **The meta says it.** `SessionMeta.failure.limit` is `{ window?,
  resetsAt }` (`AccountsService.opensAt`: the soonest moment an account has
  every window the model needs back, and its cooldown over; the strip's
  `asOf`, `room` and `fallback` are in "The limits strip" below) and
  `failure.resume` is `{ made, state: 'owed' | 'spent' }`;
  `limitStopsOf(sessions)` groups stopped threads by what is out, with the
  soonest reset and the accounts; the strip and the board read stops
  through it (`limitLinesOf`, the reader's clock; the host writes no clock
  time into a row). A `quota` stop carries `limit` even with no window
  and no reset known ("Usage is out").
  Settings → Threads has the three switches for each computer, all on by default:
  "Resume after a usage limit or a dropped turn" (under it "Up to 3 times
  in 12 hours"), "Switch to Opus 5.6 when Fable runs out" and under it "Switch back to Fable when it has room"
  (`limits.settings`, `limits.settings.set`, admin; src/shared/contract-limits.ts; the settings rows
  `limits.resume`, `limits.fableFallback` and `limits.fableReturn`; a host from before the last sends none and
  draws no row). Where agy is offered a fourth row, on until he turns
  it off: "Switch Google accounts when Antigravity runs out" (`limits.agySwitch`,
  antigravity.md "Holding and switching"). A switch turned off lets go of what its waiting
  stops held back (`switched`). A computer on an older Docket does not
  know the method and draws neither row (`lacksMethod`); any other failed
  read is said with Retry.
  Tests: src/shared/limitResume.test.ts (the rule), limitResume.test.ts
  (the resumer on fake tables), sessions-limit-resume.test.ts and
  sessions-limits.test.ts (the registry over a fake gateway),
  sessions-limit-vouch.test.ts (room through the real account service and
  headroom store), limitMove.test.ts (a move), and
  remote/crossHostThreads.test.ts (the far read). Proof:
  `bun scripts/e2e-limit-resume.ts` after a build: an isolated instance,
  real Claude CLIs and a fake Anthropic; a session limit stops three
  threads, its reset passes, all three continue with no input, and the one
  whose continues keep failing is refused its fourth resume. Its seams:
  `TEMP_CODE_LIMIT_TICK_MS`, `TEMP_CODE_LIMIT_WAITS_MS`.

- **The limits strip** (src/shared/limitStrip.ts the rule and the words,
  chrome/LimitStrip.tsx the view, lib/limitPress.ts the presses; since
  2026-12-06). While a thread is stopped on a usage limit, on any host, one
  block per limit sits in the rail's foot under its provider's usage row,
  and nothing is drawn while none is stopped (the strip rides its own
  chunk, `limitStripChunk`, mounted by UsageMeter.tsx on lib/limitShown.ts's
  cheap test; a provider with a stop and no account on this host gets a
  still head over its block, the row's glyph and empty track, `StripHead`). `limitLinesOf(sessions, clock, now)`
  turns `limitStopsOf` groups into lines: a title, "Fable is out until
  3:10 PM" (a window goes by its usage: "5-hour usage is out", "Weekly
  usage is out"; the reader's own zone on a 12-hour clock whatever the
  locale's default, `resetClock` in lib/resetClock.ts: the weekday past
  today), a detail, "3 threads stopped" while any thread
  waits for him, or "3 threads resume then" when the host owes every one a
  resume (`failure.resume.state === 'owed'`) at that one time and will
  still be waiting then (the stamp's `until`, when the host gives the stop
  up: the reset must not be past it) ("resume
  when it is back" when their resets differ, none is known, or the reset is
  past `until`), and the
  thread ids of each press. The count is amber only while a thread waits
  for him and a press is drawn. A thread a press has just continued leaves
  at once (`canContinue` is false before its first new row).
  **Two presses**, each one `session.batch` per host
  (docs/agents/fleet-switches.md) and one toast: Resume all
  (`continueLimit`) acts on the threads whose model has room now and that
  the host is not already resuming by itself (a thread with room that is
  still owed a resume is on its way: "1 thread resuming" and no press);
  Resume as Opus (`continueAsFallback`) on the Fable
  threads with no room while Opus 5.6 has some, never on one Fable can
  take, as the host's own fallback has it. A press that reaches fewer
  threads than the block counts says how many ("Resume 2", "Resume 2 as
  Opus"; `limitPressLabel`). Each press is judged by the hosts of its own
  threads: it goes only to hosts this window's key may operate and whose
  link is up, and is held (`HeldTip`, `hostsHeld`) only when every host of
  its threads is away; a key that may only read sees the words and no
  press. On the host both are `SessionRegistry.continueStops`, answered
  per thread (`batchStops`: three stopped subagents of one thread are
  "Resumed 3"). The host judges again what the strip showed, since a press
  can be stale: a thread that is not stopped on a limit is refused, so is
  a thread of a tree he paused, before its stop is taken or its count
  touched. That is the one admission every host entry that sets a stopped
  or failed thread going again passes (`restartRefusal`: the strip's two
  presses, Failed's Continue and Continue all, the failure card's Retry, a
  Resume of a stopped thread, singly or grouped), before anything hears,
  halts, claims or counts; his Resume of the tree is its way on. Its second
  half is one gate at the send: every send the host or the scheduler
  starts that is not his own typed message (the boot nudge,
  `<continue-run>`, `<host-restarted>`, an error continuation, the
  lost-transcript replay, a queued boot resume, a queued kickoff) carries
  `still` to its driver: the halt count taken at its admission, and the
  tree's pause read live beside it, so a door that skips the admission
  still sends nothing into a paused tree. The last check is at the
  provider dispatch: each driver reads it once, after all its prep and
  boot, immediately before its provider call (Claude's enqueue, Codex's
  `turn/start`, Antigravity's `session/prompt`, Muse's `turn/start`), and
  a stand-down opens no turn and says nothing running. After the dispatch
  his Pause owns the turn through its interrupt, one whose start is still
  in flight included: Codex keeps an interrupt that finds no turn id for
  the pending start and sends it for that turn alone when `turn/started`
  names it. Cursor reads it at its process spawn, and a queued `/compact`
  on Codex carries it to `thread/compact/start`. The scheduler keeps one
  durable record of what it owes each queued thread (`owed_starts`): the
  owed start's kind (the brief, or the boot nudge with its restart time),
  its exact input, and its state (waiting, picked; `stopped` when his Stop
  is saved before it settles; `cancelled` with a row Remove from queue or
  Archive took out, kept exact for his Restore). Dispatch is the flight's
  state in memory, and the record goes in that same write (`dispatched` is
  a value only older builds wrote). The record is never rebuilt from the
  transcript, except once at boot for a row queued before records were
  kept. While a start is owed (waiting or picked), every other input
  waits behind it as a plain queued message, by one check at the top of
  `sendTurn` and in `queueAdd`'s steer test (`owesStart`): his typed
  words, a steer, a master's send, a forward, Send now. It has no row
  until it goes. Every thread's queue is saved on disk
  under its own key (`saved_queues`, one row per thread, written whole at
  each change of the queue (`saveQueue`), in one transaction with the rows of
  that step, and, at boot, by the restore that promotes its
  head; gone when the queue empties or the thread goes), apart from the
  record, so no write of the record can drop them. Not saved: a message true
  only at its moment (`passing`: a review's nudge, the order for a summary of
  the updates, his notes on the looks, the watchdog's retry of a host nudge).
  At a boot the queue is back before anything runs. A turn the ledger owes
  goes first and lets the queue go at its settle; a thread at rest sends its
  queue once the boot resume is done (`sendKeptQueues`: one thread at a time,
  750 ms apart, each through the running cap), and what he sends it before
  then goes behind. Nothing wakes a paused, stopped, failed or archived
  thread, nor a head the harness refused (`refused`). A message a kill caught
  between the driver's last check and the harness is never sent again by the
  host: when nothing followed its row, a notice under it says that it may not
  have been read (`MAYBE_UNREAD`), the resume nudge asks the thread, and a
  thread of this computer that wrote it reads of it with its next turn
  (`holdNotice`). A saved word has the
  owed start's dispatch boundary: the release that takes it (the drain,
  Send now) owns it through preparation, and it stays saved, at the head,
  until the driver's last check hands it over (`handOff`). That check, and
  a read before any boot or replacement boot, fail after an Archive or
  Delete, and after his Stop or Pause since the release: nothing boots or
  is sent, and the word waits at the front of the queue with its row. A
  released word goes back into the queue one way only, the release's
  put-back (`back`): once, as its current copy (the echo once its row is
  written, so the row is never written twice), to the front, with the
  reason on the row when there is one (a refused start, Codex's lost
  `turn/start` reply included). A restart before the handoff makes it the
  start owed, with its options and its row, and the boot ledger defers to
  it; but a steer into a live turn whose resume the ledger owes goes back
  as the plain head of the queue, and the turn's recovery goes first. A
  thread has one release at a time. One list says what holds a queue
  (`queueHold`): his pause, a start owed, a compaction, a Stop's receipt,
  a release in flight or in preparation, a recovery the host owes. The
  drain returns on any; Send now answers queued on any but a recovery the
  host owes (it waits for a release's result), and the item goes after; an
  order is refused in words on the
  three that last (paused, a start owed, a recovery owed:
  `ORDER_HELD_RECOVERY`, true for a limit or a dropped turn). A release's
  claim lasts until its result (accepted, refused or uncertain); its saved
  copy retires at the last check, and a settle the claim held back gives
  the queue another look from idle or watching when it ends, whatever the
  result (a refused head is never retried by itself; a turn the release
  opened says running, Codex's turn of its own after a refused steer
  included, so the look leaves it alone). A send whose halt check has
  failed leaves through the stand-down, whatever error it met: a
  replacement boot his Stop or an Archive ended, a refusal after his Stop,
  an order's outright refusal. A boot his Stop or Pause reached ends
  stopped, whatever it returns and however it dies: one that rejects with
  his Stop pending settles as that Stop before any error is written; a
  harness that dies during that boot (Antigravity's engine says so before
  its boot rejects) is the boot's to settle, so no crash row, no cut and
  no recovery; and a boot that fails after his Pause or Stop leaves the
  release through the stand-down before any put-back (first boot and
  replacement alike). A queued Codex
  `/compact` carries the same last check as a send. At boot a saved release on a paused row goes back as the queue
  head, so his Resume releases it. A board order steered straight into a
  live turn carries its admission halt check to the driver and to a
  replacement; his Stop or Pause since ends it on its own row. An item taken from a saved queue is saved again
  when it goes back, even as the only row. Nothing drains on its own
  while a recovery owns the thread's failure (`resumer.owes`): the queue
  goes at the recovered turn's settle. A Pause of a row whose only work
  is a release in preparation is uncut, recording the row's status at the
  take; the release stands down to the head, and once the tree is
  unpaused (his Resume first or after) the queue goes as at a settle,
  with no continue nudge. Restore of an archived thread lets its queue go
  only from idle or watching; an errored row keeps it for his press. The release also owns an order's receipt on its one
  row: Codex's turn of its own after a refused steer asks the release's
  check again first (his Stop then starts nothing, and the row reads not
  delivered); the boot leaves Queued on an order the queue or the owed
  start still holds; an Archive holds an order its teardown overtook
  (Restore releases it once), and only his Stop or Pause ends one; Send
  now of an echoed order steers under the receipt id its row carries. A
  stopped or failed turn's recovery owns the next dispatch: words merely
  waiting never hold the host's resume (a release in flight does), and go
  once after it settles. Nothing
  sends from or empties the queue but the owner's release after the start
  goes out (Send now and the drain leave it alone; a /compact waits in it
  with no compaction claimed). A message into a thread whose start was cancelled with its
  row brings the record back first, as his Restore does, and waits behind
  it. The one place that ends a start (`cancelledStart`) releases its
  queue, whatever door the Stop came through (his Stop, a master's
  interrupt_agent, whose words then say stopped, not archived): in order,
  through admission, the first words carrying the first message's preamble
  when the brief they replace never went. No queue sends for a thread whose
  tree is archived or being archived or deleted. A message the thread
  would refuse is refused at once behind an owed start, never queued. A
  saved follow-up lives until its own handoff or his removal: the dispatch
  ends the record, and the saved words stay until the last of them goes,
  so a restart mid-turn (a boot at a full cap and a second restart
  included) resumes the turn and then sends them once. The release
  goes only to a settled row, one word per settle. A Stop that an Archive
  or Delete sent is saved as a teardown's and never releases or promotes
  the words behind it, live or at boot. A first brief his Stop dropped
  leaves the first message's preamble owed to the first real turn after
  it, a /compact ahead of it or not, on the thread's row (`owes_first`),
  owed at boot too when nothing was queued, and discharged only when a
  turn carrying it reaches its harness. A host move carries it, named in
  its own move module, so a host from before it refuses the move
  (firstRulesMove.ts). A restart while his Stop is saved finishes
  the Stop and makes the head of the queue the start owed, the rest
  behind it; a /compact made the start owed is the one compaction while
  it waits for a slot, and takes the claim at its send, as the queue's
  release does. A host move
  declines a cancelled child that still holds queued words, and drops one
  that holds none, moving its row archived and idle. Every
  reader acts on that record alone. The scheduler sends it, never the last
  transcript row, and a message that comes while it is owed waits behind
  it as a follow-up. Its driver's last check that passes is the dispatch.
  Two counters, no guess: his Pauses are counted apart from his halts
  (which count his Stops and his Pauses alike), and an owed start his word
  overtook acts on the counter that moved, never on a reading of the tree.
  `startQueued` alone settles a start his Stop or his Pause overtook
  before its dispatch, of either kind (the brief or the boot nudge): a
  stand-down, a boot that fails after his word, or a driver setup that
  fails before its last check (Antigravity's rejects a host send with no
  turn opened, with the tagged `SendRefused`) all settle as his word. A
  failure with no word of his keeps its reason on the row and ends the
  record: one handler (`refusedOnRow`) writes a refused setup's reason and
  then the status, for a kickoff, a restart resume and a host limit resume
  on its own model (a nudge on another model leaves its stop showing, as
  before); a failed boot keeps the one row `handleFor` writes, and a
  refusal after his newer Stop, Pause or word is no longer the attempt's
  to write. A host send whose harness exits during the driver's setup
  returns unsent ("harness gone"), so its owner keeps what it owes. His
  Restore of a row Remove from queue or Archive took out revives its
  cancelled record exactly (`reviveOwed`): a brief with its send options
  goes first, a boot nudge comes back as itself. The record goes in the
  same write as the dispatch that passes the driver's last check, so a
  restart never sends a dispatched start again; the boot ledger defers to
  a thread the scheduler owes a start (`deferToOwedStart`), free slots or
  not, and the record keeps its restart time. A thread with an owed start
  in its tree does not move (`moveBlocker`). His Pause keeps
  it owed (waiting again) and the row paused as a queued row (`{cut:
  false, was: 'queued'}`), whatever its status said. His Stop is on disk
  with the owed start at the press (state `stopped`), so a restart before
  it settles finishes it; it writes one stop row and rests the row as a
  stopped settle (a parked report waits for his next turn, the harness down
  first), makes any recovery stop a failing boot filed his, and drops the
  owed start and its ledger row, so nothing resumes it after a restart;
  his text stays on the transcript and nothing is queued. Either way the harness the start booted goes
  down, so the row holds no slot. A restart restores the record as it
  was: a picked start waits again, a dispatched value from an older build
  is the boot resume's, a saved Stop is finished.
  His Resume gives a row paused as queued back as queued, and only
  `startQueued` sends it, with no continuation. Remove from queue cancels
  that same owed start. His Stop before the dispatch counts once and waits
  for that start's stand-down; past the dispatch
  his Stop interrupts the turn it opened at once. The kickoff owns its
  outcome until its send returns: an idle its driver says meanwhile is
  held (`kicking`), so a refusal (Codex's `turn/start`) is on the row
  before the first idle any listener hears; it rests idle and is never
  queued again. Start now answers false unless the kickoff went. His Resume
  of a tree waits for a kickoff in flight in it to return, then acts on the
  row it left. The
  pause is read where it decides, and the admissions only keep what is
  heard, halted and claimed untouched and say why. The scheduler holds
  back every queued row of a paused tree (`heldBack`), `startQueued`
  refuses before either of its branches, so Start now says why, and a
  start that leaves its row queued is no start: the scheduler looks again
  only after a timer, never at once. A refused recovery is never consumed:
  a queued boot resume or a brief stays owed while its tree is paused and
  goes once after his Resume. The boot resume after a restart queues a
  thread of a paused tree as the boot resume it is (its owed start, kind
  boot), across any number of restarts. The lost-transcript replay leaves the native id gone, so the
  thread's next boot carries it. A
  refusal is told to the caller (the stopped thread's Resume throws it),
  never answered as done. The desktop menu's Continue on a thread whose
  root is paused is that root's Resume (`continueTargetOf`); the phone's
  failure card offers nothing in such a tree; an older host's unstamped
  limit row on either board counts a paused root and resumes only its
  stopped threads. Every
  client reads one target rule: a thread whose root is paused is no target
  (the desktop's strip, Failed's Continue and the child's Retry; the
  phone's strip, Home and board), read from the root's own pushed state
  and from the thread's copy only while the root is not loaded, and the
  stopped thread still counts on its line. So is
  one whose model has no room the host can vouch for (Resume all: `roomNow`
  must be true, not unknown), and one that is not on Fable, that Fable has
  room for again, or while Opus 5.6 has none (Resume as Opus); all of it is
  asked again before the harness boots and before the nudge. Resume as Opus boots the nudge's Opus harness as the
  host's own fallback does, and the row says Opus 5.6 only once the nudge
  is in: a restart before then finds the thread on Fable, with the stop he
  pressed, his. A word written into the thread by anyone but the app ends
  the press's claim the moment it is admitted.
  Every continue of a thread, whoever asks (the Continue
  button, a fleet press, the strip, the host's own resume), passes one
  queue (`nudging`, `holdingNudge`): a second continue waits for the
  first and goes only if the failure still shows, so no two nudge a thread
  twice, and his own Continue still wins over a host resume that stands
  down. His Stop or Pause ends a continue that was asked for before it,
  booting or still waiting its turn (`halts`, counted in `interrupt`,
  `stopTree` and `pauseTree`; read when the continue is asked for, which
  is the batch's arrival for a press and the tree's first step for a
  Continue of a whole tree, before anything is awaited, and again before
  each thread boots, after a Compact and retry's compaction, and before
  the nudge), so the queue never carries
  a nudge past his word; a model changed from elsewhere ends the strip's
  press too, and so does a word written into that thread by anyone but the
  app (his, a parent's: `words`), after which the press restores nothing
  over the newer turn; and a model he chose himself meanwhile stands. The
  strip's press judges and claims its threads in one step and holds their
  place in that queue through the Opus boot and the nudge; a thread another
  continue has, or a tree the resumer is
  resuming itself (`LimitResumer.resuming`), answers "already resuming". The press takes only the
  threads it continues off the resumer's books (`halted`: no host resume
  follows, and a sibling or child he did not pick keeps the resume it is
  owed), and his own press starts the night's count over for the threads
  it pressed and what is under them (`heard`). A
  thread is answered as resumed only when its harness accepted the nudge
  (the ids `continueRun` answers, or `nudged` on its throw; `failed` names
  each whose continue threw). A Fable thread's nudge goes on an Opus 5.6
  harness at the effort and context it had; the nudge, not its boot, writes
  Opus 5.6 to the row, and its row "Resumed on Opus 5.6 after Fable ran
  out" is written only then. A failed press changes nothing: the row stays
  on Fable with the limit it stopped on, in the strip; that stop is his, as
  any stop his Continue took, and the host never resumes it behind a Stop
  (a turn of its own that started meanwhile is left where it is). `restampLimits` moves the "owed" stamp both ways: it drops one
  the resumer no longer stands behind (its switch off, and the fallback
  that owed the resume moot once Fable has room), so the strip never hides
  its press behind a resume that is not coming, and adds one the resumer
  has come to owe (a Fable stop with the resume switch off, once Opus 5.6
  has room).
  **What the presses read.** `failure.limit` carries, beside `window`
  and `resetsAt`: `room` (the model has room the host can vouch for now,
  `roomRead` above; null when it cannot say, which offers no press),
  `fallback` (a Fable thread while Opus 5.6 has such room) and `asOf`. The host writes them when the
  failure lands and again on every accounts push (`refreshAccount`) and
  every 30 s (`restampLimits`, on the resumer's clock: a cooldown lifts
  with no push), one meta push per thread whose limit moved.
  **The time is true.** `AccountsService.opensRead` answers the reset with
  `asOf`: when any host last read that very reset of each full window from
  the provider (headroom.ts `readAt`: the newest dated sample, and only
  when it names the same reset; the oldest of them; null when a window
  came only from a cache). A 429 that says only which window is full
  names no reset: aliax-core then files the window as full with the reset
  its cache holds and fires the sample hook inside that call, so every
  such call goes through usageSamples.ts `observingLimit` (in
  `InProcessControl.observeLimit`, where both gateway modes reach the
  core, and at the accounts service's own two calls), and
  `HeadroomStore.observeUsage` keeps the newest reset any host holds with
  the date it was read (`readAt` on the sample): an older cached reset
  never replaces a newer one nor reads as fresh, with no dated reset on
  file the cache's stands undated, and a reset a peer read later that
  arrives after it stands in its place (`windows()` reads the newest dated
  reset apart from the newest word on fullness, for such samples alone);
  a reset that had already passed when the window was seen full is not
  that window's, so none is named and no room is granted. A time the gateway's own cooldown alone sets is
  exact: its `asOf` is the time itself, which never reads as old and stays
  put from read to read. A read older than `RESET_FRESH_MS` (25 minutes,
  two missed polls of Claude's ten-minute usage cache) or undated makes
  the line "until about 3:10 PM"; a time already past is never shown
  ("Fable is out"); the time is the soonest still ahead among the threads
  that wait, never a thread's that already has room; and once every
  stopped thread has room the line is "Fable is back". The last known time
  stays on the failure once room is back; while the model is still out and
  the picture names no time, none is kept. A usage row does not repeat a
  reset the strip under it names, seen or read aloud (`sameReset`, within
  a minute; `useLimitShown`), and its "Limited" steps back from amber.
  **Nothing twice.** The Failed banner under the title bar
  (chrome/ThreadBanners.tsx) leaves out a root whose every failed thread
  is stopped on a usage limit (`limitOnlyRoots`), and only while a strip
  is mounted in the window (`useStripSeated`): with no foot on screen the
  banner says it. A tree with any other failure stays the banner's.
  **The board.** A master's limit row is the same fact: `limitRowsOf`
  (surfaces/threads/master/boardModel.ts) turns `limitLinesOf` over the
  threads its batch holds on a limit into rows, "Fable is out until
  3:10 PM" over "3 threads stopped", and `LiveLimitRow` (MasterView.tsx)
  offers the strip's presses through `runLimitPressAt`, each to its own
  threads on the host the batch lists them on: the first as the row's
  press, a second beside it when the threads split (`LimitRowView`'s
  `also`), each held only while none of its own hosts answers. The rows
  read the held threads' metas, so a host's next stamp changes the row
  though no thread moved, and they are the same objects until a word, a
  time or a target changes. A held thread whose host stamped no limit
  keeps the older row by its model, with Resume; one the strip's rule
  let go (a press has just continued it) is in no row. A limit its host
  clears by itself (`needsHim` false, the row's `quiet`) asks nothing, on
  the desktop and the phone alike: `boardItems` puts it at the head of
  Waiting, above the threads it holds, with the queue's muted mark, and
  Needs you is not drawn for it. A quiet row keeps the optional Resume as
  Opus when it is offered (while the host waits for Fable: his to take or
  leave, R1-S10) and has no other press, and Needs you is not
  drawn for it. A thread a limit holds has the press for itself in its
  row's menu too (master/boardOrders.ts `limitMenuRow`: the row's own
  target for that thread, through `runLimitPressAt`).
  **The phone.** The rule and the words are ported word for word
  (ios/TempCodeClient `Rendering/LimitStrip.swift` and `LimitResume.swift`,
  with the same test cases), so the phone says a limit as the rail does:
  Home's top lists every paired computer's limits as one set, a master's
  board its batch's, and both press through one `session.batch` a host
  (docs/agents/ios-client.md "The rest of the phone").
  Tests: src/shared/limitStrip.test.ts (the rule and the words),
  sessions-limit-strip.test.ts (the stamps and the two presses over a fake
  gateway: a stale press, room lost while the harness boots, two presses
  at once, a press beside the Continue button, a failed Opus boot, an
  archive racing the press, a child not picked, his Stop and Pause while
  the harness goes down or boots, a Continue queued behind the press, a
  model changed from elsewhere), accounts.opens.test.ts
  (the reset and its read, a limit with no reset through the core's own
  call),
  sessionBatch.test.ts, chrome/LimitStrip.dom.test.tsx. Looks:
  `bun run ui:preview "src/renderer/src/chrome/LimitStrip.fixtures.tsx#All" --fresh --shot`.

- Upstream connections (src/main/server/upstream.ts, the fetch aliax-core
  is configured with; core itself needed no change): api.anthropic.com rides
  undici pools, one per (origin, Authorization digest) so an account's turns
  share sockets, HTTP/2 when the API negotiates it (it does), 32 sockets per
  account, free sockets kept 90 s (the server's keep-alive hint lowers it),
  idle pools closed after 3 min. chatgpt.com stays on Electron's `net.fetch`
  (Cloudflare refuses Node's TLS there) with Chromium's own pool; a Codex
  turn's large send rides the same pool by `net.request` ("A long upload"). Every
  TEMP_CODE_GATEWAY_TRACE line ends `reused=true|false h2|http/1.1`
  (`reused=n/a` on the Chromium path): undici publishes the request object
  and the socket it went on, and `upstreamTrace` ties them to the gateway's
  request. The fake provider (TEMP_CODE_FAKE_PROVIDERS) is pooled too, by
  the original origin.
- Node's HTTP/2 session may hold 10 MB (`maxSessionMemory`; undici has no
  option for it). Over that it resets every stream an answer arrives on:
  `fetch failed (NGHTTP2_ENHANCE_YOUR_CALM)` for each call of the account,
  tiny ones too. A failed fetch names its code when it has one. Two things
  fill it, and both are held off in upstream.ts: bodies that wait to leave,
  so a body goes in 192 kB pieces and 37 can wait at once; and the unsent
  bytes of a call that ended early (Stop, a deadline, a refusal before the
  body was read), which Node never takes off again. `lose` counts those, one
  piece a call at most, and at 2 MB another pool takes over once its
  connection stands (at 4 MB without waiting for it); the old one closes
  when its running calls have ended.
  A stream the server refused and reset is destroyed by us: Node leaves it,
  and its body, in memory.
- Large bodies go to api.anthropic.com as gzip (gzipBodies.ts, 64 kB and up,
  level 1, off the main thread): the CLI does it by itself on a direct
  connection and leaves it out behind a proxy, which the gateway is. It is
  the last step before the pool, so the model scan, a replay and every log
  keep the plain bytes, and a body in an encoding of its own stays as it
  is. When the API refuses the encoding, that body goes again plain, once,
  and all go plain until a restart, with one log line. Until a first gzip
  body has a 2xx, any 400, 403 or 415 may be that refusal: the body goes
  again plain once, and gzip stops only if the plain one passes. After it,
  only the API's known words count, and no other error sends anything
  again. On for a person's Mac or PC (`personsDesktop`), never on
  the box; `TEMP_CODE_UPSTREAM_GZIP=0` is off everywhere. One log line in
  ten minutes: `gzip: N bodies, X -> Y MB`. Not tried against the real API
  before it shipped.
- Each thread's model call leaves one line of numbers in `logs/model-calls.log`
  (modelCalls.ts, rotated once at 2 MB): the kind of computer, model, status,
  bytes before and after gzip, ms until the last piece was handed over and
  until the first byte came, and whether the connection was new. No text,
  account or thread. A `first=` that climbs with `sent=` is the upload.
- Deadlines (S7 of the stability sweep): a gateway control call (the
  child asking main for a credential, an account) times out at 30 s
  (gatewayWire.ts `GatewayControlTimeout`; a credential miss is
  `credential_timeout`, a 503 the failure kind reads as `network`); an
  upstream request has headers 60 s, body idle 120 s
  and total 10 min deadlines (upstream.ts; `TEMP_CODE_UPSTREAM_HEADERS_MS`
  and `_BODY_IDLE_MS` are the seams), the stage named in the failure; a
  Codex turn's stream alone has no total deadline and 300 s for each of
  the other two (`deadlinesFor`). The wait for headers starts again with
  each 192 kB of the body the socket has taken (`inPieces`), so a slow
  upload is not cut while it moves and one that stands still ends 60 s
  after its last piece; the total stays. A Codex turn's large send has the
  same by `longUpload`. A
  codex app-server RPC past its timer (30 s, `turn/start` 60 s) fails the
  turn instead of hanging it, and one stalled at boot is released or
  retried. The gateway tells main when a forwarded request goes out and
  when it is done (`onRequestStart`/`onRequestEnd` on the control plane,
  the wire's `request` event); `chooseAccount` and `pickNext` share one
  `eligible()` rule, and a model's cooldown leaves the account's other
  models available.
- What a turn says while it waits (S3, Stability 3): a `phase` event is
  activity, never a row. The claude driver's spawn hook emits
  `cli-starting` for a cold spawn and `initializing` for an adopted warm
  process, until `system/init` (the boot's word is said again right after
  the send's `running`, `phaseAfterSend`, and nothing before the spawn, so
  a cold start never reads Initializing first; the registry keeps each
  session's live phase and a `starting` or `running` leaves its words as
  the activity; a phase that lands on an idle row is kept and surfaces at
  the send), then `waiting-provider` from init (or from the send on a live
  CLI) until the top lane's `message_start`, `retrying` on the CLI's own
  `api_retry` (attempt, delay, status); a thinking or text delta or a tool
  call clears any phase. Every claude spawn carries `--thinking-display
  summarized` (`claudeExtraArgs`): the SDK process otherwise asks the API to
  omit thinking text, and Fable and Opus thought for seconds over an empty
  row. The codex driver emits `retrying` on `willRetry`/`Reconnecting` and
  `initializing` while its first send waits on the MCP servers
  (`firstTurnGate`); sessions.ts words them ("Starting the CLI",
  "Initializing", "Waiting for the provider", "Rate limited, retry 3 in 32s"; the vocabulary is
  src/shared/statusWords.ts: a comma before a phase's detail; a state word
  and its detail are two spans, or "Word: Detail" as one string
  (`plainStatus`); the host sends the detail as `SessionMeta.statusDetail`
  and keeps `activity` in its legacy two-space shape for old readers
  (`legacyActivity`), which `legacyDetail` reads with a capital) and folds them onto the
  meta like `context` (`phaseLine`). A provider request open past 15 s with
  nothing finer known (Thinking or the driver's own provider word) reads
  "Waiting for the provider, 25s", re-pushed every 5 s (`providerRequest`,
  `PROVIDER_WAIT_MS`). A Codex turn's send that the gateway cut after 300 s
  without an answer (`unansweredFor`) reads "No answer in 5 minutes,
  sending again" in the same place and under the same rule, so a finer
  state is never hidden, until any call of the thread is answered or the
  turn ends (`noAnswer`, `providerAnswered`): Codex says nothing itself for
  its first five sends, 25 minutes. The second in a row leaves one notice a
  turn in the transcript and a host line to a master on the same host
  (`whisper`: no turn starts, and an unread one goes when an answer comes).
  A call with no thread in its path (a terminal or the Codex app through
  the shared port) has no row: it stays in the limits log alone. Of the
  provider wait only the turn's own requests count (a turn starting
  forgets those still open), and the gateway ends a request the moment its
  client hangs up, cutting the upstream (`RelayResponse` in gatewayCore.ts:
  codex closes its stream at `response.completed`, and core's relay once
  waited for a `drain` that never came; docs/box.md "The provider wait, and a
  client that hangs up"). The place these words show is the transcript's
  working line (`TurnLine` in surfaces/transcript/WorkingLine.tsx on
  `workingPhase` in workingPhase.ts): Sending while the person's row is
  still `pending` (not yet echoed), the meta's activity while the turn has
  nothing of its own, then the open wait on agents, the running call
  ("Reading format.ts", told by the line alone: `toldByWorkingLine`, no row
  until it settles), Thinking, and once a streaming thought has words
  "Thinking" with the block's seconds after it ("Thinking 4s", counted from
  the block's `startedAt` on the shared second hand) and its finished
  sentences in the reasoning column under the line (`ReasoningColumn`,
  components/ui/reasoning-steps.tsx, Kobra's Reasoning Steps; one phase key
  for the whole block, `thought:<id>`, spoken as Thinking; the column folds
  away when the thought ends),
  the mark alone under streaming prose; a phase stays at least 300 ms once
  painted and one that came and went inside the hold is skipped
  (`useHeldPhase`, lib/heldWord.ts); a change of phase morphs the words
  (`MorphText`), and the line becomes the closing line when the turn ends,
  once every row of the turn has finished revealing its text (AgentMarkdown
  reports `!settled` through `useReportReveal`, surfaces/revealDrain.ts;
  TurnEnd keeps the mark till then). Once live the line is never unmounted:
  held (a card, a pause) it folds on `.collapsible-auto`, a Stop morphs it
  to Stopped at once, and the echo keeps the optimistic row's key
  (`Block.rowKey`). A refold from the rows alone (an older page on a remote
  host, the head of a local tail-first paint) runs `reconcilePending`
  (lib/tcserver/fold.ts): the optimistic row records the seq its send
  followed (`Block.pendingAfter`), and a persisted user row past it in the
  refolded log is its echo (same text first, else the next in order) and
  takes the row's key; one with no echo yet stays pending first when the
  loaded rows start past that seq, last otherwise. Before it the refold
  appended the pending row under the whole stream and the line read Sending
  for the rest of the turn (a box master on 2026-11-08, after a resume that
  reset to a tail behind the echo). A thought is no transcript row (a group opened by hand shows its whole text in the entry's place, ThinkingRow.tsx).
  The timer above the composer counts from the click: `appendOptimisticUser`
  stamps `sentAt` when no turn is open, `turnStartOf` prefers it over the
  host's later `busySince`, the settle clears it, and the slot shows at once
  for a send over a failed or stopped row. A compaction is
  activity "Compacting context" (`COMPACTING_WORDS`) from its start to its
  outcome or the turn's end, never replaced by the provider-wait line or a
  mid-compaction `running`; the CLI re-sends its compacting status every
  30 s and the claude driver emits one start (the stream state's
  `compacting` flag). A first-output
  watchdog (`FIRST_OUTPUT_MS`, 60 s after a send with nothing back at all)
  settles the turn with the silence error and puts the process down; the
  registry re-queues once, at the front, what the silent turn was opened
  with, and a second silence on it leaves the row errored
  `harness_crashed` (drivers/silence.ts). The host never sends a board
  order again: a silent turn that carried one ends with that order's
  receipt "Not delivered" (its row carries a receipt id of its own, never
  handed to the driver, kept through a start the running cap holds and a
  send put back), and the board offers the press again. An order still on
  its way to the harness the watchdog retires (a steer whose reply is
  pending) is not delivered either, and nothing recovers it. Only a plain
  message and a host continuation are retried. The rule binds the drivers
  too: an order is handed to a harness at most once (`SendOpts.order`).
  Claude's overflow recovery keeps no order to send again: once its
  compaction lands, the cut turn is surfaced (`ORDER_NOT_RESENT_MESSAGE`)
  with the order's row as it was. A steer of an order whose outcome is
  unknown, a Codex `turn/steer` reply lost (`AppServerTimeout`) or a Muse
  connection closed under it (anything but Muse's own MSP refusal), is
  `SteerUncertain`: the registry keeps the receipt it has (received where
  the harness echoed it, else sent, settled when the harness goes) and
  never hands the order over again. Only a definite refusal does. An
  order's words have one route, the driver's handoff: a `wait_for_agent`
  in flight ends as a wake carrying none of them (Ask and plain steers
  keep their words in the tool result); an app-server exit after the
  steer was dispatched, or a Muse `turn/start` whose reply was lost, is
  uncertain too, and `sendTurn` ends it at its receipt, so neither the
  queue release nor Send now puts it back; an order Claude cancelled at
  his Stop reads not delivered and is not queued again (plain steers
  still are); an uncertain receipt is marked received only by its own
  echo, never by a later turn's output, and never overwrites a Stop's
  verdict. A Codex `turn/start` whose reply is lost after dispatch (the
  start after a refused steer, or any awaited start) is uncertain too, and
  a replacement harness's uncertain reply ends at the receipt as the
  first handoff's does. The receipt goes on the order's own row, its
  steer id or its receipt id, moving an old Queued on (`stampUncertain`).
  Every queue release (`drainQueue`, Send now) carries his halt count to
  the driver's dispatch (`haltsAt`, read after the boot and as
  `SendOpts.still`): a Stop or Pause before the dispatch ends the release.
  A board order then reads not delivered on its own row, a plain message
  goes back to the front of the queue (its one saved copy, through the
  release's one put-back), and the watchdog's retry ends as before. That count and
  the release's own hold (limits' round 39: the item stays saved at the
  head until the handoff; an Archive or Delete since holds it) are one
  `still`. An echo, saved, owed or put back, carries no halt count: the
  counts live in memory, and each release binds its own. A board order always waits for Codex's `turn/start`, so a lost
  reply there is uncertain, never a send taken as done. What is retried is kept by the timer
  itself: a send that arms the first-output timer hands the driver its
  record (`SendOpts.retry`), the exact prepared input it gave the harness
  (batch news prepended included), and the driver drops it at the turn's
  first output (`DriverHandle.watched`, claude.ts and muse.ts). A send
  that arms no timer (Send now, a steer into the open turn, a wake with
  no record) never touches it. The retry goes as that input (`prepared`:
  no notices or reports added again): a message of his with its files,
  Ask, forward kept literal and author; a host
  continuation (Continue after Pause, a resume's nudge, a continue after
  a cut) as that continuation; a wake with no user row (a child's
  report) as nothing. A harness put down since (a Pause, a dead harness)
  holds no record. The registry puts the silent harness down as it tells
  the silence, before the settle releases the retry (`retireSilent`), and
  the fresh harness waits for the old process to finish closing (Muse's
  serve stays alive while it closes). His Stop ends the retry too: a
  silence on a turn he stopped sends nothing again (a steer the harness
  said it cancelled is answered on its own path), and the retry is bound
  to his Stops and Pauses when it is queued (`haltsAt`), read after the
  teardown and the boot and by the driver at its dispatch, so a Stop
  while the old harness closes ends it, its bubble said not delivered
  and the row settled. A send still waiting on its start reply when the
  watchdog fires (Muse's turn/start), whether a queued send or a live
  steer, is claimed by the watchdog first (`inFlight`, by its record):
  the close's rejection of it puts nothing back on the queue, and the one
  retry goes; after a second silence nothing is queued. A Stop that ends
  the retry, while the old harness closes or the replacement boots, lets
  what waits behind it go through the one release (`releaseHeld`), and the reports the retry carried are owed again: a
  retry that is delivered sends them, anything else parks them. The retry takes no
  report off the list, held or due, at either entry (`drainQueue`,
  `carryReports`): the settle after it delivers them in one send. A steer
  that opened the turn keeps its id: the retry marks that bubble queued
  before the silent harness is put down, then received on the fresh one,
  or not delivered when the fresh one is silent too and the host gives
  up. A CLI resumed on a transcript whose background
  task died answers the task's notification before the pending message:
  the driver takes a `task_notification` ahead of the send's own content
  as a notice turn, holds that turn's result for `NOTICE_RESULT_GRACE_MS`
  (10 s; the row stays running, the clock untouched) and drops it at the
  next message, replaying it as the turn's own only when nothing follows.
  Every `session.send` writes one span line to
  stalls.log (sendSpans.ts: `send session=<id> accepted=0 prepared=12
  handle=340(warm) delivered=… init=… first-message=… model=1900(miss 88k)
  first-content=2100`, flushed at the first content or 15 s in, a phase
  never reached `-`; `model` is the top lane's `message_start` with the
  cache's word; the first send after an eager or focus boot reports how the
  handle came up (`warm`, `cold`, `live boot=focus`), a later one `live`;
  codex notes its MCP gate on `delivered`, `mcp=1400`; `bun
  scripts/stalls-summary.ts --sends` tables the gaps per handle kind, the
  warm share and the cache miss rate), and
  a meta push names its producer in the loop line
  (`meta:4038/781ids(accounts:3900,status:138)`).
- Pre-connect (src/main/server/preconnect.ts): when a turn starts on an
  idle thread, and when the composer of an idle thread gains focus
  (`session.preconnect`, operate; the renderer asks once per thread per
  half minute), the socket the thread's account will ride is opened or its
  free one refreshed with a `GET /` (404 in one round trip), never more than
  once per account per minute (`Upstream.preconnect`). The codex origin gets
  Chromium's `ses.preconnect` under the same throttle. Boot on focus: the
  person's own pointer or keystroke in the composer (`Composer` `onGesture`,
  `askOnGesture` in lib/preconnect.ts; never a programmatic focus, so a tab
  switch boots nothing) asks with `boot`, and the host boots the harness of
  an idle or done thread with none up or booting, not archived or moving,
  once per thread per 30 s (`FOCUS_BOOT_EVERY_MS`, on the host), only while
  `ThreadScheduler.hasRoom` (under the cap, nothing queued, memory clear;
  never the focused send's exemption); nothing reaches the transcript and
  `reclaimIdle` may put it down (`SessionRegistry.focusBoot`). An unsent
  draft asks with `draft` (provider, model, project): the router's socket
  for a fresh thread of that project, and the warm shapes in its folder
  kept another retire period (`touchWarm`); no session is created.
- Warm harness (src/main/server/drivers/warm.ts; claudeWarm.ts and codexWarm
  in codex.ts): a pool by shape, one pre-spawned CLI for each of the last
  `WARM_SHAPES` (3) shapes started, per driver per host, each spawned from
  the exact spec (command, argv, cwd, env) of a thread that started, no
  session and no account. A new thread adopts the one of its shape when the
  SDK computes the same spec (model, cwd, tools, permission mode, settings and MCP server
  names are all in the argv; a resumed thread never matches); the Agent SDK
  sends the system prompt, hooks and in-process MCP servers at `initialize`
  over stdin, so the adopted CLI is initialized as if just spawned
  (`spawnClaudeCodeProcess`). Its base URL is the gateway's `~w=<id>` scope,
  rewritten per request into the adopting thread's scope (`rebindWarmPath`,
  unscoped until then); only a thread our own gateway routes (the owner's,
  or no shim) adopts or warms. Codex: the warm `app-server` is spawned and
  initialized, everything per thread arrives with `thread/start`, so it
  saves process start and the handshake only (MCP servers attach at
  thread/start). A shape's replacement spawns 3 s after its adoption or
  cold start, at once when the shape started twice inside `WARM_BURST_MS`
  (60 s, a burst); a fourth shape retires the one that started longest ago;
  each shape retires 10 min after its own last start
  (`TEMP_CODE_WARM_RETIRE_MS` for a proof); nothing warms while memory is
  under the admission floor (`setWarmMemoryFloor`, index.ts; the proof seam
  `TEMP_CODE_E2E_MEMORY_LOW=1` on an isolated instance); a start that finds
  nothing logs the first field it differs on (`[warm] claude: miss
  (tools) 2 warm`: model, effort, tools, permission, settings, cwd,
  skills (the Claude config dir of another scope), resume, empty,
  refilling, memory; an `env` miss names the keys that differ, never a
  value: `miss (env: CLAUDE_AGENT_SDK_VERSION)`, `envDiff`). A child's env
  never carries a `CLAUDE_AGENT_SDK_VERSION` this process inherited
  (`withoutHostKeys`, binaries.ts): the SDK stamps its own on a spec that
  has none and writes it into `process.env` at its first query, so an
  inherited one (a shell under another app's SDK, the older app an update
  relaunched; 0.3.280 under the box's app when the tree moved to 0.3.352)
  reached the first thread alone and the second missed its warm process.
  A warm process is never a session
  (not listed, counted, capped or load-guarded). `harness.warm` (admin)
  lists the pools with each process's retirement and the `misses` by
  field, and `{retire: true}` empties them; `TEMP_CODE_WARM_HARNESS=0`
  turns warming off. Measured on the box
  (`bun run script:e2e-warm-start`, chat threads, one turn each, two runs):
  Send → first token 2.9 s and 2.1 s cold (medians of 4; 1.5–3.3 s) versus
  0.30 s and 0.17 s adopted (medians of 3; 0.15–0.47 s) against the fake
  provider; one real claude-haiku-5-5 thread, cold, 3.06 s over a
  pre-connected HTTP/2 socket (every request after the first reused it).
  Stability 3 (2026-11-01): every pool, focus and memory case passes; one
  shape adopted 67–68 ms to the first thought, alternating shapes and a
  burst all adopted (69–91 ms), cold 0.21 s with Starting the CLI at 35 ms,
  and a real low-effort Opus thread streamed its thought (model at 2.7 s,
  the summary at 5.2 s). docs/box.md "Warm start" has the tables.
- A slow or dead MCP server holds a Claude start for 3 s at most:
  `CLAUDE_CODE_MCP_STARTUP_WAIT_MS: '3000'` in every thread's env
  (drivers/claude.ts, after the `process.env` spread; `fenceReviewSeat` and
  `sisterClaudeOptions` spread that env and keep it). The CLI otherwise
  sends no model request until every server has connected or failed: a
  server that refuses after 10 s put the first request at 15 s, one with an
  expired sign-in at 9 s, and both are now near 3 s. The CLI goes on
  connecting behind the request. A server that connects late has its tools
  from then on, and `ToolSearch` or a direct call waits for it. Our own
  servers (`app`, `work`, `orchestrator`) run in-process, and the CLI waits
  for them in full whatever the switch says: keep them in-process. Do not go
  below 3 s: 8 of 3,645 good connections took longer. The one exception is a
  job's thread handed a server that was down at its last word
  (`ownServerDown`, openServers.ts): 1.5 s, by when 96% of 609 real starts had
  every good server up. That word is asked again at each turn's end. The
  switch is in none of the CLI's documents, so `claude-mcp-wait.test.ts` runs the bundled CLI
  against stand-ins and fails if a new one drops it. Two readings changed:
  `mcpTiming` (`mcp=<ms>`, source `claude-init`) stops near 3 s, so it no
  longer says how long a slow server took; and a slow server reads `pending`
  at the first init, which `noteOwnServers` (openServers.ts) passes over, so
  the Servers page keeps its last known state until the turn's end,
  where the driver asks again. Not measured on a Mac or Windows: a local server that
  starts cold in more than 3 s there has its tools late, not never.
- **A refused sign-in** (refusedSignIns.ts). The CLI tries for 10 s to renew
  a dead sign-in, so such a server used up the whole wait at every start of a
  job's thread. After three refusals in a row it is left out of the options
  and handed over at the first init (`setMcpServers` with every other server
  named again, and `connectInBackground`, which is in the SDK and not in its
  types). Every start still tries it, beside the turn. No switch makes the CLI
  wait for some of the servers in its options and not for others.
  Refused is the CLI's word `needs-auth` and no other, read at the first init,
  at each turn's end and 12 s after the hand-over. Seen on CLI 2.1.352:
  a 401 or a 403 of the server, and a 400 at the refresh, end in it; a server
  that answers 500, a shut port, a server or a sign-in host that never
  answers end in `failed`. A sign-in host that answers 500 ends in
  `needs-auth` too, and nothing beside the word tells it apart: so refusals
  within 10 minutes count as one (the CLI also repeats its last word for 90 s
  without a try). One good answer to any Claude thread ends it, as does a
  change of the entry or of the time its sign-in runs out, the one thing read
  of the CLI's credentials file. A Mac keeps sign-ins in its Keychain: there
  the good answer alone ends it, one start later. The count is the setting
  `threads.refusedSignIns`: names, times and a short digest.

## Persistent mode

OpenAI shipped it with GPT-6.3 Astra on 2026-12-11: a turn that may work
for a day, sleep for hours and wake itself. Facts from OpenAI and from the
0.177.1 CLI are in `.temp-code/reports/oO_aSBTE728f.md` and
`.temp-code/reports/ktIzHyZId5Sc.md`; this is what Docket does with them.

- **What it is on the wire.** An effort, nothing else: `effort:
  "persistent"` on `turn/start`. Codex maps it to the Responses API's
  `disabled`, gives the model `persistent_instructions` and a deadline line
  from the catalog's `persistent_turn_budget` (86,400 s, renewed every
  43,200 s), and serves the `clock` tools (`clock.sleep`, 12 h a call at
  most; `clock.curr_time`). No app-server field, item or notification says
  the mode, the budget or the deadline; the only sign in the stream is the
  `sleep {durationMs}` item. Codex ends no turn at its deadline.
- **One rung.** `persistent` is the last of `REASONING_LEVELS` and the one
  member of `MODE_RUNGS` (src/shared/catalog.ts): a mode, not a step. Only
  the `gpt-6.3-astra` row lists it, last. So the Effort select ends in
  "Persistent" on that model alone, the composer's trigger reads "GPT-6.3
  Astra Persistent", and every place that names a model's effort says the
  word with no new part: no switch, chip, badge or id suffix. It is sticky
  as any effort is: the turns after it run at it until he picks another.
  A new thread never starts at it by default (`defaultReasoning` is never a
  mode rung; catalog.test.ts).
- **A mode rung is off the ladder's order** (`isModeRung`, `stepRungs`):
  - Nothing is nearest to it and it is nearest to nothing (`nearestRung`,
    rulesValues.ts): `ultra` asked of a ladder that ends `max, persistent`
    is `max`.
  - A thread moved to a model without it takes that model's own default,
    never ultra or max: `clampReasoning` (shared and the window's twin), a
    message that names another model or harness (`applyRunSettings`), a
    model picked in the menu (`tune`), Claude's SDK effort (`claudeEffort`,
    drivers/claude.ts), Muse (`reasoningEffortOf` sends nothing). A model
    with no ladder, or one the catalog does not know, never holds it.
  - A saved rule that names it for a model without it is fitted to that
    model's default (`fitReasoning`); a master's recipe row is refused at
    the save (`recipePickProblem`).
  - Plans' "Build effort" with no model fixed offers the steps alone
    (PlanSettingsFields.tsx; the phone's `PlanBuild.allLevels`).
  - A review before a merge runs inside its minutes, so its efforts are
    its model's steps: the pickers leave the mode out (`reviewEfforts`,
    lib/reviewScope.ts; the phone's `Reviewers.ladder`) and the host starts
    a reviewer whose set names it at the model's default (`stepReasoning`,
    mergeReview.ts).
  - A probed provider's level that happens to be named `persistent` is not
    this mode (Antigravity's ladder reads the steps alone).
- **What Docket gates.** The CLI checks no effort against the model: 0.177.1
  took `persistent` on GPT-6.2 Sol and an effort named `bogus`, and the
  server failed each mid-turn. So:
  - The driver sends it only where the thread's model lists it
    (`codexEffort`, drivers/codex.ts); on any other model the turn goes at
    that model's default. `runsPersistent(provider, model, reasoning)` is
    the one question the driver, the expected times and the long-turn rules
    ask.
  - **A subagent runs persistent only by his word.** A model policy's range
    is over the ladder's steps; the mode is open to `spawn_agent` only when
    the policy's highest effort names it (Settings, Models: the highest
    select lists Persistent last; `sliceLadder`, `effortRange`). The spawn
    table lists it then and not before. A thread is his choice, so
    `app_start_thread` and his own picker take it on any model that lists
    it. A master's recipe may name it for that model.
  - A start that names it where it is not open is refused in plain words,
    never fitted to a step (`modeRefusal`): a caller that asked for a day
    must not get minutes. "gpt-6.2-sol has no persistent mode: only
    gpt-6.3-astra does. Pick one of low|…|ultra, or name gpt-6.3-astra."
    Where the row of another computer lacks what this one's lists, the line
    says that computer's app is older.
  - The bridge's two effort enums are the host's ladder (`REASONING_ENUM`,
    scripts/app-mcp-bridge.mjs; app-bridge.test.ts holds them equal).
- **Codex's feature switches.** Read from a scratch 0.177.1
  (`codex features list`, kept beside the audit's artifacts as
  `features-list-0.177.1.txt`): `sleep_tool` is stable and on;
  `defer_current_time_tool` is under development and off, which means the
  time tool is offered outright, not deferred; `send_message_to_user_async`
  and `current_time_reminder` are under development and off as features,
  while the 6.3 row names `clock`, `send_message_to_user_async` and
  `request_user_input_async` in `experimental_supported_tools`. Features
  are a thread's (`thread/start` config), not a turn's, so none can be set
  for a persistent turn alone, and none needs to be: Docket sets neither,
  and turns off none of them (CODEX_WORK_OFF has no such name). His own
  `config.toml` with `sleep_tool = false` is left as he wrote it; such a
  thread cannot sleep.
- **What a day-long turn changes on the host.**
  - *The sweep and the warm pool.* A running row is never swept. A turn
    Codex starts by itself sets the row running (slice B), and a command
    left to poll holds the harness.
  - *Stuck and "no output".* The `sleep` item is the `sleeping` phase with
    `busyWith.until`: the row reads "Waiting 4h", working, never quiet,
    and the notifier sends no stuck (slice B). The board and the rail read
    the same row.
  - *Host lines wait out a sleep* (sessions.ts `sleptLines`, `asleep`,
    `wake`). The tool's own text in 0.177.1: "The sleep ends early when new
    input arrives for the active turn", and the binary answers "Sleep
    interrupted by new input." A host line into the turn is input
    (`turn/steer`), so a notes reminder or the estimator's ask would wake a
    model that meant to sleep four hours. While the phase is `sleeping`, a
    line (`whisper`) is held and goes when the sleep ends, into the turn, or
    ahead of the next message if the turn ended with the sleep; a line that
    owns its own life (`whisperLive`: the estimator's ask, a master's
    standing-rules edit) is not taken, and its sender sends it again. A
    subagent's report still goes in at once: it is what the thread waits
    for.
  - *His message wakes it.* A steer is `turn/steer` with the turn's id, as
    for any Codex turn; by the tool's text it ends the sleep. Read, not
    seen: the live script records it (`--steer`).
  - *His Stop* is `turn/interrupt`, one press. After it a turn that starts
    by itself is interrupted at once (slice B), the boot ledger and the
    limit resumer owe the thread nothing, and the effort stays his pick.
  - *A restart of the host.* The turn is in the `resume_after_boot`
    ledger; the boot resume starts a fresh harness and one nudge, and that
    turn goes at `persistent` because the effort is the row's. It is a new
    turn. Codex renews the allowance. The estimate still uses work and waits.
  - *A usage limit.* The stop and the resume are as for any thread
    (limitResume.ts); the `<continue-run>` turn goes at `persistent`, on
    the same account or another. `RESUME_CAP` (three a night) can run out
    on a five-hour window inside one day's run; the thread then waits and
    says why.
  - *Compaction.* Codex compacts inside the turn by itself
    (`contextCompaction`, drawn as any compaction). His Compact press and
    `/compact` queue as the command and run at the turn's end, which may be
    a day away; the composer says "Compact queued".
  - *The first-output watchdog* ends at a send's first output; a long turn
    never meets it again. *The gateway's deadlines* for a long stream are
    slice D's (upstream.ts).
  - *Keep awake* holds a Mac's display while a thread is live, never on
    battery: a MacBook on battery sleeps under a persistent run.
  - *The running cap.* A persistent thread holds one running slot for as
    long as it runs.
- **Expected times** use task or plan minutes and known waits. Without
  those, Docket says “Estimating”. The renewable allowance sets no finish.
  Asks stay twelve hours apart. See “A persistent turn” in [etas.md](etas.md).
- **Across versions** (src/shared/softEfforts.ts; capabilities.ts
  `effort.persistent`). An older build's enum lacks the word and refuses
  the frame or the saved set that carries it. What this build does:
  - Every host says `effort.persistent` in its hello and its registration.
  - To one of his computers that does not say it, a catalog and a saved
    set (rules, thread defaults, plan and review settings) go with the
    mode rungs left out (`withoutModes`: rulesSync.ts `forPeer`, the
    `catalog.exchange` answer by `hostLinks.offers`), so the older build
    reads the rest instead of dropping a whole provider or set.
  - A start on another computer is checked against that computer's own
    catalog row, which on an older build lacks the rung: refused in words.
  - Reading is soft from now on: an effort word this build does not know,
    in a request's params, a peer's start, a synced set, saved rules or a
    peer's catalog, is read as none given (`softRequest`,
    `softEffortFields`, `softEfforts`), so the default stands and nothing
    throws. The next new rung costs an older build nothing.
  - **What remains** for a Mac not yet restarted against a newer box: its
    window reads the box's catalog as sent (the box cannot tell a window's
    version), so 6.3's Effort select shows one option with no label, and
    picking it works; a thread list from the box that holds a persistent
    thread is refused by the old host-side parse where one host reads
    another's rows (a master's batch across hosts, a move), until it
    restarts; a set he saved on the new build that names Persistent is
    answered to an old follower as saved, and that follower keeps its old
    copy until it restarts. The batch ships the desktop and the box
    together; restart closes all three.
- **Proven, and how.** With fixtures and fake handles: the ladder and the
  mode set (catalog.test.ts), fit and clamp both ways and the refusal words
  (rules.test.ts, orchestration.test.ts, apptools.test.ts), the picker's
  rows per model (lib/tcserver/catalog.test.ts, the ModelPicker preview's
  two fixtures), the policy range (lib/tcserver/rules.test.ts), the bridge
  parity (app-bridge.test.ts), the driver's effort on the wire
  (codex-astra.test.ts), restart, limit resume, Stop, model moves and the
  held host lines (sessions-persistent.test.ts), the expected time
  (eta/persistent.test.ts, restate.test.ts, host.test.ts), the soft reads
  (softEfforts.test.ts), the phone's words (`swift test`).
- **One live turn** (2026-12-11, codex 0.177.1 behind the real gateway,
  `scripts/e2e-codex-cli-gateway.ts … gpt-6.3-astra:persistent`, once the
  account had room; its frames, with no account in them, are
  `drivers/fixtures/codex/turn-astra-persistent-0177.jsonl`, replayed in
  codex-astra.test.ts). The model was asked to sleep 90 s, say AWAKE while
  it worked, read the time and end with DONE. What it showed:
  - `model/list` offers `persistent` on 6.3 Astra, and `turn/start` took it.
  - **One turn**: one `turn/started`, one `turn/completed` (`completed`),
    102 s; five sampling calls through the gateway, all 200; no request of
    the app-server's own; nothing failed at the network across the sleep.
  - The sleep is one `sleep` item, `durationMs: 90000`, started 6 s in and
    completed 90.0 s later: the driver's `sleeping` phase and its end.
  - **The message it sends while it works** (`send_message_to_user_async`)
    is an `agentMessage` item with `delivery: "async"` and `phase:
    "final_answer"`, an id that starts `call_`, its text whole at
    `item/started` and no deltas. The driver draws it as any assistant
    row; only a delivery not yet seen, or questions on a message, is still
    written down as a driver note.
  - The time read (`clock.curr_time`) left no item.
- **What waits.** The script's `--steer` (does a `turn/steer` end the sleep
  early, as the tool's text says) and `--stop` (a stop in the sleep ends
  the turn as interrupted and nothing starts by itself after) cases; a run
  long enough to meet the 12-hour deadline renewal and a sleep of hours;
  whether a longer run stays one turn; then, in the app on the box: the
  wait line drawn during a sleep, the notifier quiet, the thread still
  running after the idle sweep, the finish column while the allowance renews,
  and the phone's row.

## The session's title

Claude Code names a new session by sending its whole first message again, uncached, to the thread's own model.
The driver gives it the thread's title at the start (`title` in the SDK's options, claude.ts), so that request is
never made. The title goes in `initialize`, not the argv, so threads of different titles share a warm process, and no
word of it is in the prompt. An empty title is left out, and the CLI then asks for one. A later rename does not reach
the CLI: `claude --resume` in a terminal shows the title as it stood at the start. Proof on the real CLI against a
stand-in API: drivers/claudeTitle.proof.test.ts.

## Claude Opus 5.6 and Sonnet 5.6

Added 2026-12-21 (`claude-opus-5-6`, `claude-sonnet-5-6`; no other alias). Every Claude account of his served
both on `/v1/models` that day: 1M input, 128k output, effort low to max, medium by default; $4/$20 and $2/$10 per
million tokens. The bundled CLI (agent SDK 0.3.352, CLI 2.1.352) runs both through the gateway; it only logs
`unrecognized_model` for its session-title side call, which a titled thread no longer makes ("The session's title").
Neither has a scoped cap: a thread on either counts against the account's 5h and weekly windows alone (usageMeter.ts `SCOPED_CAPS` names only Fable). Opus 5.6 is the current
Opus (`CURRENT_CLAUDE_MODELS`, Council's and Screens' Claude seat, the Fable fallback); Sonnet 5.6 starts off in his
approved models (`defaultApproval`) until he turns it on. Opus 5.5 and Sonnet 5.5 stay in the catalog.

## Agent apps: versions and updates

`src/shared/agentApps.ts` is one table of the agent apps Docket updates:
Claude Code, Codex, Muse Code, Antigravity and Cursor. Each row names the
binary, the versions Docket runs (`range`), where the newest version is read,
the installers that can own it and the switch that turns the app's own
updater off. `agentApps.test.ts` fails a catalog provider with no row unless
it is one of the hand-installed harnesses (grok, opencode, pi, omp, fx).
Later lanes (updates from afar, Update all) read only this.

- **Own updaters off.** Every child carries `updatersOffEnv()`:
  `DISABLE_AUTOUPDATER=1` (Claude), `MUSE_NO_AUTO_UPDATE=1` (Muse's launcher)
  and `AGY_CLI_DISABLE_AUTO_UPDATE=true` (agy). `harnessEnv()` adds them, so
  codex, cursor, agy and Muse children and every `--version` probe have them,
  and claude.ts adds them to the Claude child's environment. cursor-agent
  reads no variable: it replaces itself a moment after start unless run with
  its hidden `--disable-auto-update` flag, which cursor.ts passes on every
  turn. Codex has no updater. A version moves only on his press.
- **Who owns the binary** (`installOwner`, binaries.ts), from its real path:
  a `Cellar/<name>` or `Caskroom/<name>` folder is Homebrew; a path under
  `node_modules/<package>` is npm, its prefix the part before `lib/node_modules`
  (`node_modules` on Windows); `~/.local/share/claude/versions/` (or
  `~/.local/bin/claude.exe` on Windows) is Claude's native installer;
  `cursor-agent/versions/` and agy's own place (`~/.local/bin/agy`,
  `%LOCALAPPDATA%\agy\bin\agy.exe`) are the vendor's; a folder holding
  `.muse-version` is Muse's launcher. Anything else is unknown. With no
  standalone Claude the CLI is the bundled one (installer `bundled`), its
  version read from the manifest beside the SDK's entry
  (`readBundledClaudeVersion`; the package exports neither manifest.json nor
  package.json, so the row once read "bundled Agent SDK" with no version).
- **The newest version** (`newestVersion`), read with no sign-in and kept an
  hour, a failed read five minutes: Claude
  `downloads.claude.ai/claude-code-releases/latest` (plain text), Codex the npm
  registry's `@openai/codex/latest`, Muse `api.meta.ai/muse-code/channels/muse-stable`,
  agy its updater's manifest for the platform and CPU, Cursor the build named in
  `cursor.com/install`. Only a reader that asks reaches out: `doctor.get` with
  `{ updates: true }` (the Agent apps page, `runDoctor({ updates })`). The boot
  warm-up, the pickers and the catalog read the rows alone, so an idle instance
  makes no request of its own (the skills gate fails one that does).
- **The update** (`updatePlan`): Claude native or npm `claude update` (it
  works with its updater switched off; proven in a scratch HOME, 2.1.303 →
  2.1.341); Codex from npm `npm install -g --prefix <prefix> @openai/codex@<newest>`;
  Homebrew `brew upgrade [--cask] <name>`; Muse `MUSE_SYNC_UPDATE=1 muse --version`
  with `MUSE_NO_AUTO_UPDATE` lifted for that run (never on Windows); agy
  `agy update` with its switch lifted; Cursor `cursor-agent update`. An app
  with a ceiling (Muse below 1.5, agy below 2) is not updated when the newest
  is past it or could not be read ("Docket does not support Muse Code 1.5
  yet"). Unknown installs get no press, only the reason. Claude's bundled
  CLI moves only with Docket, so its update is the vendor's installer
  (`installPlan`, its updater's switch lifted): it puts a standalone Claude
  Code in `~/.local/bin`, `forgetBinaries` forgets the login PATH and every
  lookup, and the next thread runs it (`resolveClaude` takes a standalone
  newer than the bundled CLI), with no restart. The row reads "2.1.280
  (bundled) → 2.1.352" with Update, from afar and in Update all as any
  other. This is the way out for a computer set up from nothing whose bundled
  CLI the API refuses for a newer model: "Claude Code 2.1.280 does not
  support this model; version 2.1.290 or newer is required" (the mini,
  2026-12-17; proven on the box in a scratch HOME, 2.1.280 → 2.1.352). The
  card reads that refusal as `model_unavailable` (failureKind.ts
  `CLI_TOO_OLD`): "Claude Code 2.1.280 on this computer is too old for Fable
  5.2", with the version it needs and the way out, and nothing retries it.
  Since 2026-12-17 Docket bundles `@anthropic-ai/claude-agent-sdk` 0.3.352
  (CLI 2.1.352; was 0.3.280, CLI 2.1.280), so a fresh computer runs Fable
  5.2 with no standalone install (proven on the box: the bundled CLI
  answered `claude-fable-5-2` with and without `[1m]` through the gateway).
  Its `mcpServersDelivery` default is `'initialize'`, which a Claude Code
  older than 2.1.326 cannot read; `resolveClaude` never runs a standalone
  older than the bundled CLI, so no thread meets one.
- **The Doctor row** asked with `updates` carries it as `update`: `installer`, `newest`, `behind`,
  `canUpdate`, `command` and `why` (`DoctorReport`, contract.ts).
  `providers.update` runs the plan's command through the login shell or the
  binary itself, up to 30 minutes (`INSTALL_LIMIT_MS`; the window waits 31),
  then looks again and answers the new row. Its first line of refusal is the
  plan's `why`.
- **Proven on the box (Linux), 2026-12-10**: in a scratch copy of Muse's
  launcher holding a fake 1.4.14, `muse --version` with the switch left the
  check stamp alone and fetched nothing, without it rewrote the stamp and
  started the background update, and the update's own command moved it to
  1.4.28 in 8 s; cursor-agent takes `--disable-auto-update` (an unknown flag
  is refused). Claude's background updater did not fire in `-p` mode with or
  without the switch, so its switch stands on Anthropic's documentation. On
  macOS and Windows every switch is set from the vendors' documentation and
  code alone.
- **The launch gate** (drivers/installGate.ts). While `providers.update`
  runs an app's installer on a computer, every new launch of that app there
  waits for it (`launchGate`, once in sessions.ts before `driver.start`; the
  log says `[install-gate] <app>: a launch waits for the installer`). The wait
  ends with the installer, failed or not, or at `INSTALL_LIMIT_MS` after it
  started, so a hung installer holds launches no longer than it may run.
  Threads already running keep the binary they started with. A second press
  while one runs joins it (`whileInstalling`). Other apps never wait, and the
  Doctor never does.
- **Warm harnesses retired.** When the installer ends, before the gate opens,
  binaries.ts forgets every cached lookup and the Doctor (`forgetBinaries`)
  and retires the warm pool of that provider alone (`retireWarm`, warm.ts),
  so the next start launches the new binary and warms again.
- **The version a thread started on.** Each launch stamps the app's version
  on the thread's row (`sessions.app_version`, `setSessionAppVersion`, read
  from `launchVersion`, kept a minute; not an edit, so `updated_at` stays).
  `doctor.get` and the `providers.update` answer add `olderThreads` to a row:
  the live threads on a version other than the one installed, by version,
  newest first (`liveAppVersions` in sessions.ts, `withOlderThreads`).
- **Settings → Agent apps** reads it all: "2.1.311 → 2.1.320" when a newer
  version is out, Update where `canUpdate` and the window may ask that
  computer, the command behind Copy elsewhere or where Docket will not run it
  (with `why`), and "2 threads still on 2.1.280" under the version. An app on
  the newest version has no control. Update all is K3.
- **From afar (K2).** `providers.update` and `providers.install` are admin
  rows of plan one's manage table (src/shared/manage.ts, `manage` in
  `mayAct`): the giver's window and his phone reach his own computers and the
  box, an `own` computer the other `own` ones and the giver once he turned it
  on there; never a given or managed computer, never a thread. The box and the
  computer each judge it (several-computers.md "Managing another computer").
- **Install** (`providers.install`, binaries.ts `installProvider`). For an app
  the computer lacks, the maker's own user-level installer for its platform,
  one line in the table (`AgentApp.install`: a shell line for macOS and Linux,
  PowerShell on Windows, run as `powershell.exe -NoProfile -ExecutionPolicy
  Bypass -Command`; Codex is npm's own line everywhere). None for Muse or
  Cursor on Windows. An app with a ceiling installs only once its newest is
  read and inside the range (`installPlan`). It runs under the same gate as an
  update, with the app's own updater switch lifted, refuses an app already
  installed, and answers the fresh row. Settings' sheet shows the same lines
  behind Copy (`harnessInstallCommand` reads the table).
- **Windows holds a running binary** (drivers/heldUpdate.ts `HeldUpdates`).
  Windows will not replace an .exe a process holds, so there an update runs
  once none of the app's threads is mid-turn (`appBusy`: a live harness that
  is not at rest, idle or paused with nothing due). Until then the press
  answers at once with the row's `update.waitingOn`, and a look every 10 s runs
  it when the last is done. Inside the gate, before the installer, the
  harnesses of its threads at rest are put down (`putDownApp`; each boots
  again at its next message) and its warm pool retired. `when: 'now'` pauses
  the threads mid-turn (`pauseRun`), puts them down too, updates and resumes
  them (`resumePausedRun`), the update's failure included. Off Windows the
  update runs at once: a running thread keeps the binary it started with.
