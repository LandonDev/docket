# Browser B0: the numbers a browser inside Docket depends on

Measured 2026-12-19 on the owner's Mac mini: Apple M5 Pro, 15 cores, 24 GB, macOS 27.0 (26A425),
one external display at 1920×1080, scale 1 (no Retina). Electron 39.8.10, Chromium 142.0.7444.265,
in a scratch app (`docs/agents/browser-b0-harness.js`, run one experiment per launch with
`B0_EXP=capture|cdp|axfast|memory|pointer|port|video`, `B0_VW`/`B0_VH` for the view size). Not Docket's
window, not the installed app. Each view: `WebContentsView` with `backgroundThrottling: false`, in a
`BaseWindow` shown inactive. "p50/p95" are over 12–30 tries unless noted; times in ms.

`--force-device-scale-factor=2` does nothing on this Mac (`devicePixelRatio` stays 1). So
"2880×1800" below is a 2880×1800 view at scale 1: the same 5.2 MP a Retina 1440×900 pane has.

## Against the plan's §9 targets

| Target | Result | Verdict |
|---|---|---|
| Read a typical page < ~150 ms | CDP `Accessibility.getFullAXTree` + outline: local app page 42/46, GitHub repo 20/24, vscode.dev 4.5/6.4, **Wikipedia "United States" 452/468** (55,054 nodes, 20 MB JSON). In-page outline walker: 4.6/8.7, 2.9/4.1, Wikipedia 21/26 | Met for typical pages by either route. A huge page misses with the CDP tree; the in-page walker meets it everywhere |
| Act + its diff < ~250 ms | Click (3 mouse events) 5.5/6.4. Click + CDP AX read + diff 50/51 (local page). Wheel + CDP AX read + diff on Wikipedia 495/525. Wheel + viewport walk + diff: Wikipedia 35/53, GitHub 17/191 | Met, except the CDP tree on a huge page. Does not include waiting for the page to settle |
| Freeze to still ~16–50 ms | `capturePage` is frame-locked: p50 16.4–16.7, p95 16.9–19.2 at both sizes. Capture + JPEG + painted in another renderer: 1440×900 p50 16.6–16.8, p95 16.8–31; 2880×1800 p50 16.8–42.5, p95 32.9–46.4 | Met at 1440×900; at the edge at 2880×1800 (JPEG of 5.2 MP is 11–15 ms) |

## 1. `capturePage` and freeze-to-still

| View state | 1440×900 capture p50/p95 | 2880×1800 p50/p95 | Paints? |
|---|---|---|---|
| Visible | 16.4–16.7 / 16.9–17.5 | 16.4–16.7 / 16.9–19.2 | yes |
| `setVisible(false)` | 16.2–16.6 / 16.8–17.5 | 16.5–16.6 / 16.9–17.2 | **yes, live**: a colour changed while hidden shows in the capture |
| `setVisible(false)` + `{stayHidden: true}` | 4–17 | — | yes |
| Removed from `contentView` | **never resolves** (3 s timeout, with or without `stayHidden`) | same | — |
| In a window never shown | rejects "Current display surface not available for capture" | same | — |
| Never added to any window | resolves an empty image at once | same | — |

- The capture waits for the next frame (60 Hz, 16.7 ms); minimum 2–4 ms. First captures right after a
  heavy load had outliers of 114–148 ms (one run).
- Encoding the still, p50 (p95): `toBitmap` 0.3 (0.6) / 1.1 (1.5); `toJPEG(80)` 3–5 (5–9) / 11–15
  (18–23); `toPNG` 7–22 / 25–73. Use JPEG or the raw bitmap, never PNG.
- Freeze path measured: `capturePage` → `toJPEG(85)` → data URL → `<img>` in another renderer, until
  its next `requestAnimationFrame`. The rows in the targets table are this path end to end.
- So: hide the page with `setVisible(false)` (it keeps painting, and capture still works) and never
  remove it from the window while a capture may be pending. Set `backgroundThrottling` at creation:
  on Electron 39, toggling `setBackgroundThrottling(false)` on a hidden view can leave it blank
  (Electron PR #52844, fixed in 42+ only).

## 2. CDP through `webContents.debugger`

| Method | Works? | Numbers |
|---|---|---|
| `Accessibility.getFullAXTree` | yes | see table below |
| `Target.setAutoAttach {autoAttach, flatten: true}` | yes: a cross-site iframe (127.0.0.1 → localhost) attaches with its own `sessionId`; `sendCommand(m, p, sessionId)` routes to it | child frame's AX read 1.1 ms. The top page's tree does **not** include the cross-site frame: read each frame session |
| `Input.dispatchMouseEvent` | yes | click (move, press, release) 5.5/6.4; 20 clicks → counter 20 |
| `Input.dispatchKeyEvent` | yes | 5 keys (down+up) 12.9 total; `Input.insertText` 40 chars 0.8; value correct |
| `Page.setInterceptFileChooserDialog` | yes: `Page.fileChooserOpened` 15.7 ms after the click, `DOM.setFileInputFiles` sets the file, no native dialog | |

AX read, p50/p95 (cold first read):

| Page | AX nodes | JSON | CDP read + outline | Outline lines | In-page walker, whole page | Walker, viewport only |
|---|---|---|---|---|---|---|
| Local app page (300-row table) | 5,257 | 2.3 MB | 42 / 46 (58) | 3,056 | 4.6 / 8.7 | 2.1 / 3.1 |
| github.com/microsoft/vscode | 2,554 | 1.3 MB | 20 / 24 (30) | 707 | 2.9 / 4.1 | 1.6 / 2.1 |
| vscode.dev | 541 | 0.2 MB | 4.5 / 6.4 (10) | 97 | — | — |
| en.wikipedia.org/wiki/United_States | 55,054 | 20 MB | **452 / 468 (525)** | 9,182 | 21 / 26 | 12.9 / 17 |

- The CDP cost is the size of the tree crossing into the main process (Wikipedia: 20 MB of JSON; the
  outline step itself is 21 ms). `getFullAXTree {depth: 8}` is fast (18 ms) but drops most of a page.
- The in-page walker (isolated world, roles from tags and ARIA, names, short refs on interactive
  elements) is 10–20× faster and returns a 7–315 KB outline. Through CDP's own
  `Page.createIsolatedWorld` + `Runtime.evaluate` it costs the same (3.0/4.0 local, 25/28 Wikipedia).
  It is not Chromium's computed accessibility (names and roles are approximations).

## 3. Memory and CPU per page

| Page | Renderer footprint (real) | Renderer RSS (`getAppMetrics`) | Load |
|---|---|---|---|
| `about:blank` | 16 MB | 80 MB | 62 ms |
| Local app page | — | 115 MB | 70–84 ms |
| Wikipedia "United States" | 144 MB | 237–244 MB | 420–548 ms |
| GitHub repo | 117 MB | 217–219 MB | 376–837 ms |
| vscode.dev | 255 MB (+ two worker processes, 166 and 182 MB RSS) | 460–501 MB | 786–1003 ms |

- `getAppMetrics().memory.workingSetSize` on macOS is resident size, shared pages included; the real
  cost is `footprint -p <pid>` (phys_footprint). Electron reports no memory on Linux at all.
- Idle CPU per page after load: 0–0.1 %.
- Shared processes after 5 pages: browser 140 → 189 MB RSS (footprint 54 MB), GPU 63 → 103 MB, network
  utility 41 → 148 MB.
- `Network.enable` on a GitHub load (3 pairs): ~1,000 events, ~1 MB of event JSON into main; main CPU
  46–48 ms → 71–86 ms per load (+25–40 ms); renderer +4–6 MB; load time unchanged (376–411 vs
  378–401 ms). Cheap enough to leave on while a thread drives a page; off otherwise.

## 4. The agent's pointer

| Approach | Move cost p50/p95 (idle page) | Same, page busy 150 ms of every 250 | Cost | Notes |
|---|---|---|---|---|
| 20×20 view above the page, moved with `setBounds` | 0.06 / 0.15 | 0.02 / 0.05 | one renderer, 15 MB footprint | Independent of the page; not in the page's own captures |
| Full-size transparent overlay view, moved by JS | 0.33 / 0.48 | 0.11 / 0.23 | one renderer | **Eats every click** meant for the page: Electron 39 has no per-view click-through |
| In the page, isolated world, closed shadow root | 0.46 / 0.57 | 0.12 / **139 (max 150)** | none | Freezes while the page's main thread is busy; the page's DOM sees the host node; shows in the page's captures |

Recommendation: the small view moved with `setBounds`. Flicker was not judged by eye or screen
capture (no screen capture here, to keep out of the Capture thread's way); the numbers say the small
view never waits on the page.

## 5. `--remote-debugging-port` and agent pages

- With `--remote-debugging-port=9333`, `/json/list` and the browser endpoint's `Target.getTargets`
  listed all three views: a plain one, one with `devTools: false`, one in `persist:agent`. An outside
  WebSocket client ran `Runtime.evaluate` in each, including the one our own `webContents.debugger`
  was attached to.
- Nothing in Electron 39 hides one webContents from the port (`GetOrCreateAll()`; `devTools: false`
  only blocks opening DevTools; `--remote-allow-origins` only checks the `Origin` header).
- Docket opens a port only when `TEMP_CODE_DEBUG_PORT` is set (`src/main/index.ts:90`, `debugPort`),
  and a packaged build only beside an isolated data folder. So the installed app has none. But
  `bun run dev:prod` (port 9220, his real data) would expose an agent page with his cookies.
- Keeping agent pages off it: when a debug port is open, give agent pages an in-memory partition and
  refuse 1Password fills (simplest); or use `--remote-debugging-pipe` for proofs; or run agent pages in
  a helper process with no port (costs a second browser process).

## 6. 1Password

- 1Password 8.12.50 is installed and running; it ships `libop_sdk_ipc_client.dylib`, the library the
  SDK loads. The `op` CLI is not installed (2.44.0 is current).
- `@1password/sdk` 0.6.0 (1 Dec 2026): `new DesktopAuth(accountName)` is stable since 0.4.0
  (10 Feb 2026) and reaches the whole account, Personal vault included.
- Approval is per account and per process; it lapses after 10 idle minutes or a 1Password lock. So
  Touch ID asks at the first fill after each Docket launch, after each lock, and after any 10-minute gap.
  `op`: per terminal session (tty + start time), 10 idle minutes, 12-hour cap; how it keys a
  tty-less child is undocumented.
- Catch: the SDK `dlopen`s an AgileBits-signed library into the caller. Docket ships with the hardened
  runtime and without `com.apple.security.cs.disable-library-validation`, so the signed app will
  probably refuse it (inferred, not run). Ways round: that entitlement, an unsigned helper child (its
  name shows on the prompt), or `op`.
- 1Password's own `1password-mcp` (in the app bundle) manages Environments only; it cannot read a login.
- **Unproven, needs him at Touch ID:** that his account authorizes, the prompt's text and process name,
  whether each call resets the 10-minute timer, `op` without a tty. Nothing was signed in or approved.

## 7. MCP `notifications/tools/list_changed`

| Harness | Version | Reacts? | Takes effect |
|---|---|---|---|
| Claude Code | 2.1.352 | yes, since 2.1.0; also for servers that never declared `listChanged` (2.1.346) | next turn; reported not usable mid-turn (issue #31893) |
| Codex CLI | 0.179.0 | no by default (handler only logs); yes with the `mcp_tool_list_changed` feature (under development, off) | with the flag, the next model request |
| Muse Code | not installed here | unknown: no doc, source or issue | — |
| Antigravity `agy` | 1.6.0 | partial: has `handleToolListChanged`; 1.5.11 re-listed in 1 ms | next turn at best; 1.5.17 reported neither turn |

Docket today: Claude threads get add-on tools live and rely on the next-turn re-list
(`src/main/server/addons/exposure.ts`). Codex, Muse and agy reach the app tools over HTTP, which sends
no notification; only the stdio fallback sends one, after `repo_open`. A browser tool set that grows
mid-thread reaches Claude next turn and the others not at all: list the browser tools from the start.

## 8. A view's frames as video

| | 1440×900 | 2880×1800 |
|---|---|---|
| `beginFrameSubscription`, animated page | 30 fps (capped), main 3.8–8.2 % CPU | 30 fps, main 19.7–20.6 % |
| + `toBitmap` + ffmpeg `h264_videotoolbox` | `toBitmap` 0.34/0.6 ms; main 11–14 %, ffmpeg 7–11 %, GPU 3–4 %, ~1 Mbit/s | `toBitmap` 1.3/1.5 ms; main 33 %, ffmpeg 25–28 %, GPU 4–5 %, ffmpeg 136–151 MB |
| CDP `Page.startScreencast` (JPEG) | 60 fps, main 33 % | 60 fps, **main 124 %** |
| Static page | frames only on change (0.2 fps), ~0 % | same |

- ffmpeg's share includes a BGRA → NV12 conversion on the CPU (the encoder takes NV12). The repo's own
  VideoToolbox path (`native/tc-computer/Sources/Capture/VideoCapture.swift`) takes the pixel buffer
  directly and should cost less; not measured here.
- Screencast is too costly at 60 fps (base64 JSON through the debugger).
- **Seen 3 times in about 15 launches:** the page reported `visibilityState: hidden` from load, and
  neither subscription nor screencast got a frame ("Invalid resolutions constraints: 0x0"). Hiding,
  minimising, covering the window with another, and `setVisible(false)` all kept the page painting,
  so the cause was outside the app (likely what was on screen at the time). Not reproduced on demand.

## Limits

- One machine, one 1080p scale-1 display; Retina numbers are from pixel count, not a Retina screen.
- Heavy pages are live public sites; their size changes over time.
- The act + diff numbers do not wait for network or animation to settle; a real "act, then diff"
  needs a settle rule, which adds time.
- Pointer flicker not judged visually; 1Password, `op` and Muse untested live; Codex's flag not
  confirmed in the 0.179.0 build.

Full research report with sources: `.temp-code/reports/iS-A40tnjrRC.md` on the Mac that ran it.
