# A new thread's access

Every new thread or chat, however it starts, takes the access his New threads set names (Settings →
New threads → Access) for its own workspace on its own host; where he has set none, the app's one
built-in (`DEFAULT_THREAD_DEFAULTS.permission`, `edits`, src/shared/defaults.ts). No start path
carries a fallback of its own. The table of every path and what it did before is
`.temp-code/plans/landed/F-full-access-everywhere.md`.

## One rule on each side

- **The host** (`newThreadPermission`, src/shared/defaults.ts, called once in `SessionRegistry.create`):
  what was asked, else `resolveThreadDefaults(workspace)`, never above a `ceiling`. A paired key
  without `approve` is held to `edits` (`accessCeiling`, shared/capabilities.ts, judged as the door
  judges an asked `auto`, so a device key's admin counts for nothing) on every start it reaches:
  `session.create` and `plan.implement` (index.ts), remote MCP `start_session` (remote/facade.ts), and
  Work's starts it presses for (a play, Run now, a capture, a nudge, a meeting brief:
  `threads.start({by})`). `requiredCapability` refuses an ASKED `auto` on `session.create`; everywhere
  else the ceiling lowers it, and it holds the default too. A key's build also holds to the plan
  thread's access.
- **The window** (`newThreadAccess`, lib/session.ts; the workspace store answers through
  `setNewThreadAccess`): every draft built by `newSession`/`newDefaultSession` shows his defaults for
  its host and workspace (the project's workspace for a project thread), else the built-in. The
  composer shows that live on an unsent draft he did not pick (lib/shownAccess.ts `useShownAccess`,
  read in the store's snapshot: the built renderer's React Compiler froze it when it was read in the
  hook's body), so a draft made before the defaults loaded catches up.
- **A draft sends no access unless he picked it** (`accessPicked`, set by the composer's picker;
  `accessParams`, carried by `ensureCreated`). The host then decides from its own copy of his
  defaults: right host, right workspace, whatever the window had loaded. A remembered draft
  (lib/projectDrafts.ts) keeps a pick; a mode only seeded is re-read at rebuild.
- **The phone** does the same: a draft shows `defaults.get` for the computer and workspace it files in
  (`DraftDefaults`, kept across launches; `auto` reads as `edits` for a key without approve) and sends
  an access only when he picked one, and a provider, model and effort only when he picked a model.

## What inherits, and why

- An agent's child (spawn_agent, an orchestrator's children, `app_start_thread`, a master's batch,
  threads across hosts, the merge reviewer) takes its starter's access: the grant he gave that thread,
  never more. These are the only host starts that pass `permission`, as `<starter>.permission`.
- A plan's build (Start build…, the phone's Implement) is a new thread: his default, or his pick in
  the dialog; never the planning thread's. The host's own start on `plan_complete` holds to the plan
  thread's access as a ceiling (a plan an agent started at `edits` builds at `edits` at most).
- Work threads the host starts (routines, plays, meeting prep, the Waiting on nudge, digest, review)
  take his default for their workspace. They used to be fixed at Full access. Their provider, model
  and effort are his New threads set for the workspace too (work/threads.ts passes none), unless a
  routine names its own model or effort; the per-workspace Work model they used to read is unread.
- His own pick on a thread (the picker on a thread, or on a draft before its first send) stays.
  A thread that is lower only because an old build fell back stays as it is; he raises it with the
  composer's access picker on that thread.

## What access never changes

Full access releases nothing Work holds (every outward act waits for his press in the Outbox; no
grant is made), loosens no narrowed thread (`WorkModule.callRefusal`, `harnessDenied`,
work/narrowing.ts). Away answers what it answered before. Every
provider has a mode for each policy (Claude `bypassPermissions`, Codex `never` + `danger-full-access`,
Cursor `force` with no sandbox, Muse `:unrestricted`); FX has no access picker.

## Full access asks nothing Away would allow

A thread or subagent at Full access raises no approval card: it allows exactly what Away allows
(`askDeciderOf` and `decideAsk` in src/shared/away.ts, over `awayVerdict`), with no row, whether Away
is on or off. With Away on, Away answers only what Full access would have asked him, and only that
gets a row: an agy thread, which asks for every command, no longer writes "Allowed while away" for each. That covers a
harness's own prompts on every provider (Claude Code's safety checks call `canUseTool` even under
`bypassPermissions`: `cd` into `.claude`, heredocs, `export`), the host's cards through
`requestApproval` (computer confirm cards, the session tier's Run now, add-on and skill cards), the Mac
bridge's reads, commands, jobs and writes (`threadRunsUnattended`) and a box thread's computer cards
on the Mac (macComputer.ts `ask`). What Away denies or holds still asks him, as a card: a computer act
flagged `pay` or `subscribe`; in a Work thread `addon_add`, `addon_remove`, text into a password field
and the outward or flagged acts Away holds; the Work floor on the Mac (`workMustAsk`). Questions are
not approvals: Full access leaves them to the ask setting of the thread's master, under which a
batch thread's question is answered with its recommended option (`never`, the default) or asks
him (docs/agents/away-from-computer.md "Questions"). An allowed ask writes no notice and no tally: the tool's own row is the
record. Who decides is read from the thread's access at the ask (sessions.ts `askDecider`), so a child
decides by its own: a subagent, a batch child or a far host's child inherits its parent's access at
start (orchestration.ts, apptools.ts, crossHostThreads.ts) and keeps it; a change on the parent
reaches only children started after it. A change of access ends the turn; the next turn runs under the
new one. Proofs: sessions-away.test.ts "Full access decides as Away does",
crossHostThreads.fullAccess.test.ts (two hosts, both directions), macComputer.test.ts,
macBridgeWrite.test.ts.

## In a Work thread

The same three modes. One Docket names them as it does everywhere, with the same lines. Classic names
them by what a Work thread does on its own (work/composer/access.ts, the Work composer's settings popover): Supervised reads "Asks first" (asks before it changes a file or
runs a program), Auto-accept edits "Edits on its own" (changes files, asks before it runs a
program), Full access "Works on its own" (changes files and runs programs without asking). The list
ends on "Sending, posting and sharing always wait for your press.": the hold above, which no mode
loosens. The defaults and the pick rules are the ones above; only the words change.

## Across a workspace link

A thread started across a link (`app_start_thread {workspaceId}`, apptools.ts `startAcrossLink`, and the far
host's `startLinkedCode`) names no mode: it runs at his New threads access for its own workspace, never the
starter's grant ([workspace-links.md](workspace-links.md)).

## The model: the same rule

A new thread's provider, model and effort follow the same shape as its access. His New threads set
(provider, model, effort) for the thread's own workspace on its own host decides, unless he picked.

- **A draft sends no model unless he picked it** (`Session.modelPicked`, set by the composer's model
  picker and effort control; `modelParams` in lib/tcserver/commands.ts, carried by `ensureCreated`):
  provider, model and reasoning go together, or none of them go. The context window is the
  window's own choice, which no Thread default holds: `context1m` goes as the draft shows it,
  picked or not. A remembered draft
  (lib/projectDrafts.ts, lib/workspaceSnapshot.ts) keeps the pick.
- **The window shows what the host will use** (`withNewThreadModel`, lib/session.ts; the workspace
  store answers through `setNewThreadModel` with `modelSeed`, lib/tcserver/defaults.ts): every
  unpicked draft is set to his defaults for its host, workspace and type, else the built-in. When
  the defaults load or change, `sessionStore.reseedDrafts` (subscribed in App.tsx) sets every
  unsent, unpicked draft again, so the composer's harness, tools and slash commands follow. His
  last context window (1M) and speed pick (fast) still ride where the model offers them
  (`mergeModelSettings`); his last effort no longer leaks into a new draft. A draft's own rule holds
  over every re-seed (`sessionStore.keepDraftRule`, set by the dock from its subject's `seed`): a
  mail chat's draft that becomes Muse when his defaults land moves to Claude, as a pick.
- **The host decides** (`SessionRegistry.create`): `params.provider ?? d.provider`, the model or the
  provider's catalog default, a research thread on Claude whatever the default, an effort clamped
  to the model it resolved to (`clampReasoning`, src/shared/catalog.ts), so a named model of
  another provider never carries an effort its harness refuses, and `context1m` stored only for a
  model that offers the 1M window (`supportsContext1m`; one the catalog does not know keeps what
  was asked).
- **After the create** the store takes the host's provider, model, effort and window (and access)
  for whatever the draft did not pick (`mergeMeta`), and the first `session.send` switches nothing.
  Before this, draft adoption kept the draft's own values, so a dock draft made on the built-in kept
  showing Auto-accept edits on a thread the host had made at Full access (commands.test.ts runs the
  writes `onSubmit` makes after the create).
- **What the window has heard**: it reads his defaults when a link opens, after its own save, and
  again on each `workspaces` push (workspaces.ts `refresh`, `readDefaults`). A host sends that push
  whenever a synced setting changes (`setSyncedSetting`), from any client or from following the box
  (remote/rulesSync.ts), so an unpicked draft shows the host's current defaults about a second after
  the host has them; a burst of pushes reads once more after the read that is out (`reread`). A read
  that fails keeps the last answer and marks it stale (`useThreadDefaultsStale`). The
  host still decides from its own copy at the create: a desktop that has not yet followed a change
  made on the box starts the thread at its old defaults, and the label says the same.
- **Picked on purpose**: a second opinion and a hand-off (he chose the harness and model in the
  menu), the Mail chat's move off Muse (MailDock.tsx `onClaude`, a rule of the product, kept over a re-seed). Start
  build's dialog sends the model it shows (the plan thread's, by the product's rule) to
  `plan.implement`. A new tab opened by moving a thread to another project takes his defaults.

## One request for a new thread's first send

On a host whose hello lists `create.draft` (HOST_FEATURES, src/shared/capabilities.ts), a draft's first send is one
`session.create` (`foldOf`, lib/tcserver/commands.ts): the create's own fields as above (his picks or none, the
context window, `about`), then the steps the window used to send after it, in their old order: the Mac bridge
(`bridge`), a dock's items or mail chat, the draft's Fast or Ultrafast (`tune`, as `session.tune`) and the message
(`send`, as `session.send`, last). The host runs each step as the request the window would have sent, through the
caller's capability check, the path fence and the one dispatcher (src/main/server/createSteps.ts), so a refusal is
the separate call's own error, and the new-thread defaults and the key's ceiling are the create's
(`newThreadPermission`, `withNewThreadModel` unchanged). A send that fails leaves what create-then-send left: the
thread, his message on screen, the send's error (the reply's `sendError`; the window adopts the thread as a folded one,
reading the rows the send stored, his row and its error row, which create-then-send heard on its subscription, and
throws the error). A failed mail chat step still sends nothing. A host with `create.steps` alone folds a dock's draft
(`firstMessage`) and nothing else; an older host gets create, bridge, tune, send. No thread exists before he sends.
Tests: commands.test.ts "a new thread's first send on a host that folds a draft whole", createSteps.test.ts,
createSteps.server.test.ts (operate and approve keys, the fence's error, the defaults).

## The guard

`src/renderer/src/lib/accessGuard.test.ts` fails on a create that sends a model other than his
pick (`...modelParams(session)` alone), on a Work path in the window that names a provider, model or
effort (MailDock's `onClaude` is allowed, with its reason), and on a literal mode or a fallback of its own in the
window, a `policyForMode` outside a pick or an existing thread's change, a create that sends an
unpicked mode, a host start that passes a `permission` other than its starter's or his pick, and a
second `?? d.permission`. The paths with his default at Full access: lib/newThreadAccess.test.ts
(window), server/newThreadAccess.test.ts (host); on a host of its own:
`bun --preload scripts/lib/electron-stub.ts scripts/proof-full-access.ts`. The model's paths:
lib/newThreadModel.test.ts (window), server/newThreadModel.test.ts (host).
