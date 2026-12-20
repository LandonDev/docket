# Hand-off: A7, one kind of thread

Branch `r7-one-kind-of-thread`. Base: master `c1143719c`, then merges of `origin/r7-only-your-window` (A1, 8e5fd10b1),
`origin/r7-workspace-grants` (A2, 83eb09c3d) and `origin/r7-any-repo` (A4, db5ad2f85), in that order. My commits
are the last eight, after the merge of `r7-any-repo`: `git log --oneline <that merge>..r7-one-kind-of-thread`.
The account is docs/agents/one-kind-of-thread.md.

## What changed

- **The flip.** `work_settings.oneKind` on the job's home, off when absent. One switch row in One Docket's project sheet
  (OneKindSwitch.tsx, map row `job.oneKind`) sets it through `work.workspace.set`. Optional `oneKind` on the settings
  wire schema and patch; Swift contract regenerated (one optional field, source compatible).
- **The kind at birth.** `session_one_kind` (new table) stamps a Work thread of a flipped job, or a project thread
  whose job is on this host, at create (sessions.ts `oneKindJob`). A subagent is its parent's kind. Never a reviewer,
  a Work Chat, a free thread or his own `by: 'owner'` thread. Not on `SessionMeta` or the wire. Kept until archived.
- **Starts.** A Work thread of the kind starting into a linked repo gets a project thread of its job (both tool sets,
  sends held) instead of a marked thread (scope.ts `scopeAtBirth`).
- **Any mix.** `batchMayHold`: a master of the kind holds every fenced thread of its own job (`fencedJobOf`).
- **Repo instructions.** A Claude project thread of the kind gets its repo's `CLAUDE.md` and `.claude/CLAUDE.md` on its
  system prompt, read once at birth from its fresh worktree and stored once per root.
- **Budget.** `oneKind.standing` (256 bytes): the kind adds only one short heading per instruction file.

## What I proved (tests only, made-up workspaces, on the MacBook)

- work/oneKind.test.ts (19): the press check for every caller kind, starts, the master's mix, job tools by its own
  sector and their end on unlink, Purdue, instruction-file reads (links, hard links, pipes, the 40 KB cut), the prompt
  as born, the fence whole.
- work/oneKindBirth.test.ts (12): a real registry and Work mount: his flip on and off, refusals for a thread socket, a
  bare socket and an MCP key, A1's door, Purdue refused and never read, kept for good, subagents, a home that is slow or
  fails, nothing on the wire, the stored text read through a subagent chain.
- OneKindSwitch.dom.test.tsx (3), promptBudget.test.ts, and scope, core, registry, settings, projectThreads,
  claude-driver and the project DOM tests unchanged and green.
- Headless pictures of the sheet's new row, dark and light (`ui:preview`, scene "One kind of thread").
- Two rounds of an Opus 5.5 high security read: 7/10, five findings, all fixed; then 9/10, two notes, both fixed.

## What I did not prove

- Nothing on his real data, and no window: tests and headless pictures only.
- Warm start: not given. Every fenced thread still spawns cold (see Walls).
- Muse and Antigravity reading the repo's instruction files: not checked. Codex reads the checkout's `AGENTS.md` for a
  fenced thread already.
- The switch over a relayed lane: a job homed on another Mac, flipped from this window through the box, arrives with
  `via` and is refused. A job homed on the box takes his direct key. Not tried on a real pair.
- Known failures that are not mine: `work/fence.test.ts` "Codex: the Work home, argv…" fails on this Mac on the base
  too; `claudeMdBudget.test.ts` fails on A1's unlinked `only-your-window-handoff.md` (A1 must add its link).

## What a thread can newly reach or ask

- A Work thread of the kind can start a project thread in a repo its job is linked to, without his press. That child
  has the job's Work tools (by the job's sector key) and the code tools, behind the fence, sends held.
- A master of the kind can hold Work threads and repo threads of its own job in one batch.
- A Claude project thread of the kind reads its repo's committed `CLAUDE.md`, as a code thread in that repo does.
- Nothing else: no new tool, no server, no key, no reach to another job, no change to `codeToolsHidden`.

## Walls and rules (each a refusal in code with a test)

- Only his press flips it: `mustPressOneKind` refuses a thread's socket, a bare socket, a peer (unregistered too), a
  relayed lane, an `own`, `device` or `pending` key and an MCP key; A1's door refuses a bare socket first.
- Purdue is withheld: the flip on is refused, the switch not offered, a stored flip never read.
- The fence at birth on every provider: the kind is stamped only on a fenced thread; the harness fence is unchanged.
- No route to an unfenced thread: a subagent stays a Work thread; a start is a project thread or refused when the repo
  is not linked; a master of the kind holds no free thread, no `by: 'owner'` thread, no other job's thread; a moved
  thread keeps its fence and loses only the kind.
- Job tools only for its own job, rechecked each call (`projectJob`, `linkedJob`): an unlink ends them.
- Every send through a Work tool held: a project thread requires his press (`projectPressRequired`).
- Never his full LifeOS key: the add-on scope is the job's sector.
- A thread never flips the setting, grants itself or answers its own card (A1, A2 walls unchanged).
- Its own writes never reach its prompt: instructions read once at birth; a pipe, a hard link, a link or a swapped
  file reads as nothing.
- Warm start stays off for fenced threads: a warm `claude` reads the shared Work root, which a running thread's shell
  can write.
- Rule, not wall: a landed `CLAUDE.md` can carry words from a mail a thread read; review before merge on the project
  is its control, as for any landing today.

## Decisions

- The kind is a birth stamp in its own table, off the wire, so Classic and the phone are untouched.
- `codeToolsHidden` unchanged: the code tools a Work thread lacks need a checkout, which A4's `repo_open` gives.
- Warm start left cold for fenced threads (security, above).
- Instructions read by the host once at birth, not through Claude's project tier (which would load hooks).
- Purdue withheld (reversed my first call after the security read).
- `jobBatchProblem` unchanged: a Work master's steps stay the land step alone until A6.
- One Docket's New thread needs no change: in a job's tab it already starts a Work thread or a project thread
  (`origin` → `fromJob`), and the host stamps the kind.

## Proof the master should run on a copy of his real data

1. On the copy, in Cosmic's project sheet: the switch shows, presses on and off (Saved), and Purdue's sheet has none.
2. Flip Cosmic on. New thread in Cosmic with no repo: its row in `session_one_kind`; Classic and the phone show it once.
3. From that thread, `app_start_thread {workspaceId: <cosmicweb>}`: the child's `link_from` has `projectSector`, it
   lists Work tools and `merge_branch`, and a `slack_send_message` waits for his press.
4. A Cosmic master of the kind holds a tracker errand (Work) and a cosmicweb build in one batch; adopting a free
   code thread is refused.
5. A Claude project thread of the kind: its first request carries cosmicweb's `CLAUDE.md` once; `bun run
   script:measure-real-first-request` stays within 3,000 tokens of the same thread unflipped plus the file.
6. Flip back off: a new thread is the older kind; the earlier ones keep theirs.

Typecheck and guards: left to landing.
