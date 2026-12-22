# Skills: one store, materialized per host

docs/box.md "Skills: one store, materialized per host" is the long
account; the plans are .temp-code/plan--OsNna4IcfKO.md (the store core)
and .temp-code/plan-JBpcLz-eGMhp.md (the drivers).
- **What one is.** A folder with SKILL.md at its root and the files beside
  it (src/shared/contract-skills.ts), global or a workspace's, a workspace
  row shadowing the global one (`visibleSkills`). `skillProblem`
  (src/shared/skills.ts) refuses a SKILL.md whose frontmatter does not
  name the skill, unclean or secret paths, anything under `<skill>/scripts/bin/`,
  a native binary, past 512 files or 16 MiB, and the name `synced`. The
  `skills` and `skill_files` tables (src/main/server/skillStore.ts) hold a
  skill whole, written in one transaction; `skills.set` and `skills.remove`
  carry `expectUpdatedAt`. One copy, on the box, through `StoreSync` as
  for add-ons.
- **A job and its repos** (src/main/server/work/shelf.ts, `JobShelf`). A
  workspace's threads have its own skills, those of every workspace he
  linked it to, and the global ones; of one name the nearer wins, its own
  first, then the first linked. So a job's thread has the skills of each of
  its repos, a repo's thread those of each of its jobs, and never those of
  a second repo of the job (`shelfRows`, shared/skills.ts). It is read from the link rows: nothing
  is copied, and his press on a link moves the views at once (`shelfChanged`).
  "Keep work and code apart" or "Fence this workspace’s threads" on for a
  job takes it out, both ways. Purdue starts fenced, so none of its skills
  reach another job's thread and none reach it; a thread working for it in a
  repo goes by Purdue's own skills, not the repo's (`scopeOf`). On another
  computer a stand-in follows its job's skills from the job's home
  (`RulesSync.jobScopes`, storeSync.ts), saves one there, and goes by the
  home's last word on his two settings (`shelfHeard`).
- **Where it is written** (src/main/server/skills/). views.ts: each
  provider (claude, codex, muse) has a `global` view, and a workspace has
  a `ws-<id>` view only when what its threads get differs. agy has a
  `global` view too (`SKILL_VIEWS`, shared/skills.ts): the skills every
  app gets (`'all'`) and those that name agy. A row names agy with the
  `antigravity` flag beside `harnesses`, which still names only the three, so
  an older host or the phone reads the row as before and drops the flag; the
  store's column keeps it as a trailing `"antigravity"` in the JSON list
  (`encodeApps`, `decodeApps`), and all four named is `'all'` (`appsOf`).
  Settings' skill dialog offers the Antigravity box where agy is offered or
  the skill already names it (SkillDialog.tsx); `skill_write`'s `harnesses`
  takes `antigravity` too. materialize.ts
  (`SkillMaterializer`) writes each view as a generation,
  `<userData>/harness/<provider>/<view>@<12 hex>/skills/<name>/`, built
  beside its place and renamed in, files 0444, an unchanged skill
  hard-linked from the last generation; `gc()` at boot and hourly removes
  a generation no view or scope pointer names. A store change (or the
  text map's) builds every view's changed generation in the background, a
  skill a slice, so a spawn's `dirFor` finds it ready and builds nothing;
  it builds at once only for a change the background run has not reached,
  and its freshness check stays synchronous (materialize.test.ts). **Off the
  loop:** a step yields its file work (`Io`): `dirFor` does it at once, a
  background run awaits it through `fs/promises`, and `gc()` and the boot's
  leftover sweep remove old generations the same way; a run waits while
  /proc/pressure is at 40% or more (remote/offLoop.ts, up to five minutes),
  and one run at a time. materializeLoop.test.ts writes about 18,000 files
  with every synchronous file call costing 1 ms and holds the loop under
  100 ms; the old run held it 1.1 s at a time. pointers.ts keeps one
  stable path per (provider, scope),
  `<userData>/harness/<provider>/scope/<global|ws-<id>>`, re-pointed by
  rename. skillText.ts localizes the other host's paths in text files
  through memory sync's path map. import.ts runs once, on the Mac: every
  skill under the home folders into the store (`skills-imported:v1`).
- **The app tools** (skills/tools.ts): `skill_list`, `skill_write`,
  `skill_remove`, deferred on Claude and listed by the bridge on every
  codex and Muse thread. A change to a skill a person or an import wrote
  last asks a card (Away allows it); a denial writes nothing; a skill that moved
  since it was read is refused; the answer waits for the write-out. A skill
  goes to the thread's own workspace unless `workspace` names one linked to
  it. A thread of a job, in the job or in one of its repos, saves for that
  job and those repos only, never for every workspace (`workSkillRefusal`).
- **What each CLI reads.** Claude: `CLAUDE_CONFIG_DIR` is an owned dir per
  scope, `<userData>/harness/claude-config/<scope>/` (skills/claudeRoots.ts),
  its `skills/` one link per store skill through the scope pointer by its
  bare name, `synced` the person's account-synced bucket, every other
  entry a link into the person's dir; a routed Anthropic row holds
  `CLAUDE_CODE_OAUTH_TOKEN=routed` for the gateway; a live CLI calls
  `reloadSkills()` at the first send after its pointer moved; the warm key
  splits by scope alone. It is not a plugin dir, since a plugin's skills
  are always named `<plugin>:<skill>`. A Work thread runs under a root of
  its own, `<userData>/harness/claude-config-work/<scope>/`, with the same
  skill links and none of the person's entries but `projects`, `CLAUDE.md`
  and `.credentials.json` (`ensureClaudeWorkRoot`;
  [work-scope.md](work-scope.md)); a job's thread runs under
  `claude-config-job/<scope>/`, which adds his commands, agents, rules,
  output styles and his listed settings ("The settings folder" there). Codex (skills/codexSkills.ts): each
  home SKILL.md disabled per process (`-c skills.config`), the scope's
  generation as its extra root (`skills/extraRoots/set`), and `needsReboot`
  when a home SKILL.md appeared since the spawn. A `/skill` named in a
  message reaches Claude Code, Codex, Muse and agy as one line pointing at the
  skill and its SKILL.md path, never the body, with one line more saying a
  compaction drops a skill's text and the rules a thread keeps go in its notes
  (`SKILL_NOTES_LINE`). Claude Code read by path because a skill run through
  its Skill tool is attached again after every compaction, up to 20,000
  characters each (docs/agents/prompt-overhead.md "Skills across a
  compaction"); a Work thread's Claude Code keeps the Skill tool, which reads
  for it inside the fence (`skillTool`). A leading `/skill` is Claude Code's
  own to run, as before (slash.ts `expandSlashRefs`; the Muse and
  Antigravity drivers call it too, and the slash menu lists their threads'
  store skills); agy reads `<profile>/config/skills`, which each account's
  profile links to its global view (antigravityProfiles.ts
  `configureAntigravitySkills`, a junction on Windows; no workspace scope);
  commands and prompts with no skill behind them are still inlined, and
  Cursor still gets bodies. Muse
  (src/main/server/museConfigDirs.ts): a config dir per (account, scope)
  whose `skills` links the pointer. Muse Code 1.4.14 also lists what it
  finds in other harnesses' home folders (`~/.agents/skills`,
  `$CODEX_HOME/skills`, tagged `origin-family`) and has no switch to stop
  it: a known gap, which the drivers' `--gate` reports on every run.
- **The home folders** (~/.claude/skills, ~/.codex/skills,
  ~/.agents/skills, ~/.config/muse/skills) are no live source after the
  import: never synced, never moved, renamed or deleted. What still reads
  them: the import itself; Codex's scan of the home SKILL.md paths at each
  spawn and turn, to disable them; Claude's `skills/synced` bucket, linked into the
  owned root; Codex's `.system`, which the slash menu still reads
  (commands.ts `configureCommandSkills`, `readHome: false`). Settings →
  Skills (src/renderer/src/surfaces/settings/skills/) says under its title
  that threads read skills from there.
- **The spike.** `bun run script:spike-config-dirs -- --host box|mac`
  (scripts/spike-config-dirs.ts) runs one experiment per id against
  loopback fakes; its answers are in .temp-code/findings/claude-config-dir.md.
  Rerun it after a CLI update.
- **Proofs.** `bun run script:e2e-skills-store` (two headless instances:
  the import, the seed, the views and their path text, a rewrite under a
  reader, the card, the slash menu, a restart) and `bun run
  script:e2e-skills-drivers`: its `--gate` runs the real CLIs of one
  headless instance against the spike's fakes (scripts/lib/spikeFakes.ts),
  and `--host box|mac` runs real turns by hand. Both `--gate` modes are
  publish rows. A seed lands as several store writes, each its own run that
  writes one view after another and waits while the host is loaded
  (`calm`), so a proof waits for every view it checks, never for one view
  as a sign of the rest.
- The skills drivers gate uses the user's `~/.bun/bin/bun` through
  `scripts/lib/proofBun.ts`, so an ancestor npm `.bin` cannot select another
  runtime. It waits for the gate build before starting that child.
