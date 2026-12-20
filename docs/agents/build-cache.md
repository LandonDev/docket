# A thread's folder: packages, typecheck seeds, the build in parts

Every build thread works in its own worktree and used to start cold: a
typecheck read all 8,343 files of the renderer and 6,500 of main, a proof
rebuilt main, preload and the renderer for one changed file, and some
worktrees held a 2.4 GB copy of node_modules. Three caches and one command
take that away. None is required: every command works without them as
before, and nothing here tells a thread how to work.

Measured on the box (2026-12-19, load 4 to 14, about 50 threads running):
the hand-off .temp-code/reports/r7-build-cache-handoff.md has every number.

## `bun run ready`

scripts/ready.ts makes a folder ready in one place and does only what is
missing; run it in a new worktree, run it again whenever.

- **Packages.** A worktree links the main checkout's node_modules while that
  holds what the worktree's own bun.lock names (scripts/lib/buildParts.ts
  `lockDrift`: every package bun.lock places, by folder, against the version
  installed; a git pin by bun's `.bun-tag`, which holds the commit; a package
  locked to another platform is never drift). When it does not, or with
  `--own`, the worktree gets its own: hard links to every file of the main
  one (126,000 files in 2 s, no bytes copied; scripts/lib/readyDeps.ts
  `linkTree`), the packages that differ left out, then `bun install
  --frozen-lockfile` fetches those. A package with a `binding.gyp` (node-pty)
  is copied, so the install's rebuild never writes into the folder every
  other thread reads. `.vite`, `.vite-temp`, `.cache` and a stray
  `node_modules/node_modules` stay behind (two Reacts, memory note "box
  worktree own node_modules"). The install's environment lets bun's git
  fetch read its bare clone (`installEnv`, memory note "bun install of a
  moved git pin"); an Electron left without its binary is linked from the
  main one (`electronWhole`, memory note "worktree needs Electron dist").
  In the main checkout it changes nothing and says what is behind: every
  worktree reads it. A hard link is the same file in both trees, so a file
  written in place in an own tree (an editor, `cp` over it, an rsync of a
  dev core) is written in the main checkout too: replace files there, or
  run `bun run ready --own --copy <package>`, which makes that package
  real copies (in a tree that already has its own, in place).
- **Typecheck.** Plants the nearest seed (below) when the folder has no build
  info, and says from which commit.
- **Build.** Says which parts `build:changed` would keep, copy or build.

`--say` says what it would do and changes nothing.

## Typecheck seeds

`bun run typecheck` keeps each tsc's build info in the checkout's git dir
(`<git-dir>/temp-code-tsc/{node,web}.tsbuildinfo`), so a second run reads
only what changed: 357 s and 8.5 GB cold, 11 s and 3.9 GB with nothing
changed. `typecheck:node` and `typecheck:web` now run one tsc of that same
script on the same build info (they used to run cold every time).

A checkout with no build info starts from a **seed** (scripts/lib/tscSeed.ts):

- A green whole check (both projects) of a clean tree leaves its build info
  as the seed of HEAD's tree, under the repo's common git dir
  (`temp-code-tsc-seeds/<tree>/`, the newest 16 kept, about 3 MB each), when
  HEAD is on the project branch, or in the app's own detached checkout of a
  commit about to land (`treeAt`): the landing's own step says so with
  `TEMP_CODE_TSC_SEED=1` (mergeReview.ts passes `seed` to `runGateStep`,
  gateRun.ts `gateEnv` sets it and drops one inherited from outside). A
  batch's gate, a job's step, a thread's branch and a thread's own detached
  tree leave none: their commits reach master through a landing, whose
  check leaves theirs.
- A checkout's first check takes the seed of HEAD's tree, or of the nearest
  first-parent commit behind it (200 back), made by the same TypeScript. tsc
  writes each file name as a path from the build info's folder, so the names
  are moved to the new checkout and its node_modules (`moveBuildInfo`).
- **A seed warms; it decides nothing.** tsc keeps a hash of every file it
  read in the build info, and checks again each file whose text differs and
  every file that reads one. A type changed in an imported file fails the
  warm check (tscSeed.test.ts runs the real compiler: an imported type, a
  package's types in node_modules, a file the seed never saw, a seed cut
  short; and on this repo, in the hand-off). A seed that cannot be read, or
  is another TypeScript's, is passed over and the check runs cold.
- Writes go to a folder beside the store and are renamed in, so a reader
  never sees half a seed, and two checkouts saving at once lose nothing.

`merge_branch` and the gate run `bun run typecheck` in the app's own checkout
of the commit (review-before-merge.md). That checkout keeps its own build info
(the clean is git's and the build info is in the git dir), so it is warm from
the last landing; a seed warms it only when it is made again from nothing.

## The build in parts: `bun run build:changed`

scripts/build-changed.ts gives the same `out/` as `electron-vite build`,
building only the parts whose sources changed. electron.vite.config.ts builds
the parts `TEMP_CODE_BUILD_PARTS` names (all when unset).

- **A part's key** (`partKey`) is a hash of every file of the tree it can
  read, as git reads it (blob ids, and the hash of an edited or untracked
  file), of every package installed against bun.lock (its version, and
  bun's tag for a git pin), of the platform and node, and of the variables
  and `.env*` files the config reads.
- **The package files a part read.** A package can change in place with
  neither version nor tag moving (aliax-core, @muse-code/sdk and work-kit
  are bundled into main, and core work rsyncs new source over
  node_modules). So each build records every node_modules file the part
  read with the hash of its bytes (`packageReads`), in the folder's record
  and beside the part in the store. A part is kept, or taken from the store,
  only while every one still hashes the same in this folder
  (`packagesMoved`); a part that read a package installed otherwise than
  bun.lock names is not stored at all, and a store entry built from other
  package files is replaced by the newest build; a taker reads the entry's
  `reads.json` again after its copy and takes nothing if it changed. A
  package file written while the build read it fails the run, as a source
  file does. Names are written with `/` on every platform (`packageFileName`:
  Windows' realpath gives backslashes). Main and the renderer bundle
  packages and always read some (`PACKAGE_PARTS`), so a record of theirs
  with no package reads (a reading that failed) is never current, stored or
  taken; preload keeps every package external and reads none. A key names
  what a part is blind to (`PART_BLIND`), never what it reads, so a new
  folder is in every key until someone says otherwise: main is blind to
  src/renderer, src/hosted and src/preload; preload to those and src/main;
  the renderer (with the hosted pages, built from it) to src/main,
  src/preload and native/. docs/, ios/, infra/, .github/ and top-level
  markdown are in no key. A test file is in the renderer's key alone, since
  Tailwind reads every file under its root for class names.
- **The check on the key.** Each build writes down every file it read
  (`partSources`: Rollup's modules and watched files, the hosted pages' as
  the renderer's). A part that read a file its key leaves out, one outside
  the tree, or one git ignores is built but not kept, and the run names the
  file (`strayReads`). So a wrong `PART_BLIND` costs a rebuild, never a
  stale part.
- **Folder-bound parts.** Main's source map holds electron-vite's
  placeholder for an imported resource (`?asset`), a hash of the file's
  absolute path, so a main built in another worktree differs from this one's
  in `index.js.map` (not in `index.js`). Main is stored under its key and
  its folder (`FOLDER_BOUND`, `storeKey`): shared only with the folder that
  built it. Preload and the renderer were shown the same across folders.
- **The bundle map in name order.** Rollup emits assets in the order their
  reads finish, so two whole builds of one tree listed out/bundle-map.json's
  chunks in two orders. The file is written in name order (`bundleMapText`)
  and compared that way, and it names a package's module from its
  `node_modules/` (`moduleName`): a worktree linking the main checkout's
  node_modules and one with its own read the same module at two paths.
- **Kept, copied or built.** A part is kept when this folder's record
  (`<git-dir>/temp-code-build/parts.json`) says its files under out/ were
  built from the key the tree has now and every file still has its hash (a
  plain `electron-vite build` since then shows as changed files). Else the
  repo's store (`<common-dir>/temp-code-build-store/<part>/<key>/`, three of
  each part kept) may hold it from another worktree: copied in and checked
  file by file. Else it is built. `--all` builds everything; `--no-store`
  neither takes nor gives.
- **What a whole build writes whichever part changed** is written every run:
  `out/code-base.json` (the base stamp, code-only-updates.md), the commit in
  `out/bundle-map.json` (`head`, which gateBuild.ts and the soaks read), and
  the two native helpers main's build starts (each skips itself when current
  or off the Mac).
- **A file edited during the build** makes a bundle of two states (memory note
  "never edit source during a build"). The tree is read before and after the
  build; a part whose files moved in between is not recorded, and the run
  fails naming them.
- One build writes a folder's out/ at a time: a lock in the git dir, made
  with O_EXCL so of two runs started together one gets it. It holds the
  run's pid and start (`processStart`), and is taken over from a holder that
  died, from a pid that now names another process (a crash, a reboot), and
  when it has read empty for 5 s (a run killed between making and writing
  it). A refusal names the lock file.
- **Never partial by accident.** electron.vite.config.ts builds the parts
  `TEMP_CODE_BUILD_PARTS` names only while `TEMP_CODE_BUILD_SOURCES` names a
  folder that exists, which build:changed makes for its build and removes
  after (`partsAsked`). A list left in a shell fails any other build with a
  message instead of building part of the app. The gate's steps drop both
  variables (`plainEnv`), and release-publish.sh, release-publish-win.sh
  and the box's deploy script unset them before they build.

The gate, a release, a publish, a packaged build and box-update never run
build:changed: they run `electron-vite build`, which builds everything as
before.
