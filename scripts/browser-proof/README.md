# The browser proof

A window proof of the in-app browser (docs/agents/browser.md) on a Mac nobody is sitting at: the real app, its real
`WebContentsView` pages, the real fence. It never touches the installed app, its data or its vault.

- `launch.sh [dir]` (default `/tmp/b2-proof`): starts the fixture sites, seeds a scratch profile, builds this tree
  (`PROOF_SKIP_BUILD=1` when the build is fresh) and runs the build on that profile with its own Aliax folder, a
  DevTools port of its own (`PROOF_PORT`, default 9347) and the proof's door open (`TEMP_CODE_BROWSER_PROOF=1`,
  `TEMP_CODE_BROWSER_ON_DEBUG_PORT=1`). It takes out every variable an agent's shell hands down (the installed app's
  process guard sweeps what carries its marks), refuses a port something else holds, and writes its pids to
  `<dir>/{site.json,dev.pid,window.pid}`. Stop only those pids.
- `site.mjs`: two servers that stand for a thread's own dev servers (the bench's pages: `/` the shop, `/frame` a form
  from another site, `/docs`, `/danger`, `/debug`, `/canvas`, `/files`, `/signin`, and `/attack`, which tries what a
  hostile page tries) and a third that stands for one of Docket's own listeners. `/secret-hits` on the first lists the
  requests that reached the third: the proof wants none.
- `seed.ts` (`bun run script:browser-proof-seed`): two workspaces, three threads (`proof-a` and `proof-b` in one
  workspace, `proof-c` in the other) and a `port` row for each fixture server under `proof-a` alone.
- `cdp.mjs`: `eval '<js>'` in the window, `call <thread> <tool> '<json>'` for the thread's side of the tools through
  the proof's door, `shot <file.png>`, `targets`.

One Docket is a restart switch: set `localStorage["docket.oneDocket.enabled.v2"] = "true"`, clear
`localStorage["docket.layout.launch"]`, and reload the window before the first call (the tools exist only once a One
Docket window has bound its pane).
