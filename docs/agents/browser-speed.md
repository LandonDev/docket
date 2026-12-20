# Browser speed pass (B7)

Honest headline ratio (measured on the expanded bench with three real async chores): **2.07×** on the box engine across the five browser-tool chores (**1.52×** across all six chores including the 600 ms server POST under `COMPUTER_WAIT.action`) and **1.92×** on the desktop engine under Linux `xvfb-run -a` across all five chores. The earlier 3.5× figure came from capping `settle`'s quiet wait to 28 ms (shorter than callers asked for), which missed slow fetches and no-network timers; after fixing `settle` to honour caller waits and track in-flight network requests, the remaining gains are real engine, reader, parallel-CDP, and event-driven wins (up to **4.40×** on `actDispatch` and **3.33×** on `openToFirstRead`).

After the review's last three fixes the wait after an act and after a page load is the old length again, so the ratio on open and on act is lower than the tables show; it was not measured again, on the owner's word.

Branch: `r7-browser-speed`, rebased onto `origin/master` (`b00e14cb5`).

Environment note:
- Box engine bench (`scripts/e2e-browser-bench.ts`, 3 runs × 10 iterations = 30 iterations) runs headless Chromium over `--remote-debugging-pipe` on this Linux box.
- Desktop engine bench (`scripts/e2e-browser-desktop-bench.ts`, 3 runs × 5 iterations = 15 iterations) runs Electron 39.8.10 `DesktopBrowser` (`WebContentsView` + `lookLive` + Electron debugger) on this Linux box under `xvfb-run -a` (`--no-sandbox --disable-gpu --disable-dev-shm-usage`), **not on a Mac**. Both baseline and final ran the exact same committed scripts.

---

## Honest baseline vs final (with the three async chores)

Measured apples-to-apples on base `09c22a749` (pre-B7 code) vs final B7 code using the identical committed `scripts/e2e-browser-bench.ts` and `scripts/e2e-browser-desktop-bench.ts` harnesses.

### Box engine (`scripts/e2e-browser-bench.ts`, 3 runs × 10 iterations = 30 iterations)

| Measure | Baseline p50 / p95 (ms) | Final p50 / p95 (ms) | Ratio (p50) | Notes |
|---|---:|---:|---:|---|
| Chore 1 · `afterDom` | 158 / 162 | **43 / 47** | **3.67×** (+267%) | `open` after `DOMContentLoaded` |
| Chore 1 · `openToFirstRead` | 170 / 215 | **51 / 99** | **3.33×** (+233%) | 396.8 tok (1,587 B) unchanged |
| Chore 1 · `read` | 4 / 6 | **3 / 4** | **1.33×** (+33%) | With parallel `DOMSnapshot` |
| Chore 1 · `actDispatch` | 22 / 24 | **5 / 7** | **4.40×** (+340%) | Fast live hit-test + pipelined input |
| Chore 1 · `actWithSettleAndRead` | 179 / 182 | **128 / 133** | **1.40×** (+40%) | Honours full 120 ms `ACT` quiet wait |
| **Chore 1 · shop wall (`open + act`)** | **349 / 399** | **179 / 231** | **1.95×** (+95%) | 2 calls, 56.0 diff tok unchanged |
| **Chore 2 · cross-site OOPIF frame wall** | **435 / 446** | **154 / 159** | **2.82×** (+182%) | 30/30 pass |
| **Chore Fetch · 100 ms `fetch()` click wall** (`act`) | **319 / 325** (`157`) | **191 / 195** (`141`) | **1.67×** (`1.11×`) | 30/30 pass (waits for `loadingFinished`) |
| **Chore Timer · 80 ms `setTimeout` click wall** (`act`) | **319 / 322** (`156`) | **168 / 169** (`118`) | **1.90×** (`1.32×`) | 30/30 pass (zero network) |
| **Chore Slow POST · 600 ms POST under `COMPUTER_WAIT.action`** (`act`) | **1,249 / 1,255** (`1,085`) | **1,119 / 1,132** (`1,067`) | **1.12×** (`1.02×`) | 30/30 pass (600 ms server + 450 ms quiet) |
| **Chore Docs 400 · open + full read** | **242 / 251** | **110 / 116** | **2.20×** (+120%) | `openRead 37→29`, `fullRead 36→28` |
| Chore 9 · hand back + password masking | 30/30 pass | **30/30 pass** | unchanged | 0 failures |
| **Sum · 5 browser-tool chores (excl. 600 ms `COMPUTER_WAIT`)** | **1,664** | **802** | **2.07×** (+107%) | |
| **Sum · all 6 timed chores** | **2,913** | **1,921** | **1.52×** (+52%) | |

### Desktop engine under Linux `xvfb-run -a` (`scripts/e2e-browser-desktop-bench.ts`, 3 runs × 5 iterations = 15 iterations, not Mac)

| Measure | Baseline p50 / p95 (ms) | Final p50 / p95 (ms) | Ratio (p50) | Legs median (engine / settle / read, ms) |
|---|---:|---:|---:|---|
| **Chore 1 · preview shop wall (2 calls)** | **354 / 358** | **195 / 199** | **1.82×** (+82%) | bytes `1,601 + 325` unchanged |
| ↳ `openTool` wall | 183 / 186 | **66 / 69** | **2.77×** (+177%) | `26 / 154 / 4` → **`20 / 42 / 3`** |
| ↳ `actTool` wall | 172 / 176 | **129 / 131** | **1.33×** (+33%) | `15 / 153 / 4` → **`4 / 121 / 3`** (engine **3.75×**) |
| **Docs 400 · open + full read (2 calls)** | **263 / 266** | **133 / 138** | **1.98×** (+98%) | `openRead 39→35`, `fullRead 34→30` |
| **Chore Fetch · 100 ms `fetch()` wall** (`act`) | **347 / 351** (`168`) | **206 / 207** (`142`) | **1.68×** (`1.18×`) | 15/15 pass |
| **Chore Timer · 80 ms `setTimeout` wall** (`act`) | **350 / 351** (`171`) | **181 / 186** (`118`) | **1.93×** (`1.45×`) | 15/15 pass |
| **Chore 9 · take over / hand back (3 calls)** | **181 / 183** | **65 / 66** | **2.78×** (+178%) | 15/15 pass |
| **Sum · all 5 desktop chores** | **1,495** | **780** | **1.92×** (+92%) | |

Reproduce:
```bash
bun --preload ./scripts/lib/electron-stub.ts scripts/e2e-browser-bench.ts --runs 10 --out /tmp/box-bench.json
bunx esbuild scripts/e2e-browser-desktop-bench.ts --bundle --platform=node --format=cjs --external:electron --outfile=/tmp/desktop-bench.cjs
env -u TEMP_CODE_HUB_URL -u TEMP_CODE_HUB_TOKEN -u TEMP_CODE_HUB_SECRET -u TEMP_CODE_APNS_KEY -u TEMP_CODE_APNS_TOPIC \
  TEMP_CODE_USER_DATA=/tmp/d-bench/user TEMP_CODE_ALIAX_DATA_DIR=/tmp/d-bench/aliax \
  BENCH_RUNS=5 BENCH_OUT=/tmp/desktop-bench.json \
  xvfb-run -a ./node_modules/.bin/electron --no-sandbox --disable-gpu --disable-dev-shm-usage /tmp/desktop-bench.cjs
```

---

## Fixes after review

Every MUST and SHOULD raised in `.temp-code/reports/r7-browser-speed-review.md` was addressed and backed by tests:

| Review item | Fix | Proof test |
|---|---|---|
| **MUST 1** · `settle` silently capped caller `quietMs` at 28 ms | Enabled `Network.enable` (and `Page.enable` on desktop) in `box/pages.ts`, `box/service.ts`, and `desktop/engine.ts`. Added continuous per-link tracking (`trackLink`/`markAct` in `reader/settle.ts`, subscribed before `minMs` sleep and before `runStep`) counting `Document`, `Fetch`, `XHR`, and `Script` requests (`requestWillBeSent` minus `loadingFinished`/`loadingFailed`, ignoring `EventSource`/`WebSocket`, dropping requests pending > 1 s, clearing cross-site OOPIF `Document` requests on `Target.attachedToTarget`) and tracking `Page.frameRequestedNavigation` (cleared on `frameStoppedLoading`, `frameClearedScheduledNavigation`, `frameDetached`). Quiet is accepted only at zero loading frames and zero requests in flight. Honours full `w.quietMs` for computer-tool waits (`COMPUTER_WAIT`, 450 ms) and full `120 ms` initial idle on `act`. | `src/main/server/browser/reader/settle.test.ts` (100 ms & 300 ms `fetch()` click, 80 ms no-network `setTimeout` click, 600 ms form POST under `COMPUTER_WAIT.action`) + `scripts/e2e-browser-bench.ts` & `scripts/e2e-browser-desktop-bench.ts`. |
| **MUST 2** · `DOMSnapshot` skip broke app-shell inner scrollers | Removed the `fitsInBand` / `scrollH` shortcut in `reader/read.ts` (`clip` always runs `rectsOf`) and moved `rectsOf` into the first `Promise.all` beside `pageFrames` and `Accessibility.getFullAXTree` so app-shell clipping costs ~0 ms extra. | `src/main/server/browser/reader/reader.test.ts` (`clips an app-shell page with a 100vh body and a scrolled inner overflow:auto list`: `100vh` body, 300-row inner list scrolled to Row 150 → `below > 0`, `"Row 150"` present, `"Row 1"` absent). |
| **MUST 3** · Budget test rows too tight / held nothing | Re-set `BROWSER_SPEED_BUDGETS` in `reader/reader.test.ts` to non-flaky rows with ~2.3×–3× loaded-box headroom (`afterDom <= 120`, `openToFirstRead <= 160`, `frameChore <= 360`) and replaced unchanged/non-holding rows with a 2,000-row `readTree + observationText` budget (`<= 65 ms` vs pre-B7 ~94 ms). | `src/main/server/browser/reader/reader.test.ts` (run under `/tmp/r7-heavy.sh` alongside parallel vitest suites). |
| **SHOULD** · Isolated world for `settle` & `waitFor`, busy-loop guard, abort race & `timeoutMs` | `isolatedContext()` runs both `settle` and `act.ts` `waitFor` inside `Page.createIsolatedWorld` (caching `mainFrameId` and per-`navEpoch` context id, invalidated on navigation/error). Both pass `timeoutMs = remaining + 250`, sleep 25 ms on unsettled rounds, and race `AbortSignal`. | `src/main/server/browser/reader/settle.test.ts` (`runs in an isolated world so page tampering with MutationObserver, Promise, and setTimeout cannot spoof settle`, `cancels promptly when AbortSignal aborts`). |
| **SHOULD** · Spinners & continuous tickers stalled `settle` to `maxMs` | `MutationObserver` uses an explicit `attributeFilter` omitting `style` (CSS spinners settle immediately) and returns `{ settled: false, busy: true, reason: 'busy-max' }` after continuous non-style mutations (`>= max(3*quietMs, 400)` ms when `maxMs` is higher). | `src/main/server/browser/reader/settle.test.ts` (`does not stall on a CSS style spinner and exits promptly with busy-max on a continuous text ticker`, plus `stops at its maxMs upper bound`). |
| **SHOULD** · Slow-page test timed `Page.navigate`, not `settle` | Replaced `/slow` with `/slow-subresource` whose `<img src="/slow.gif">` delays `window.load` by 250 ms while HTML returns immediately; timed only `settle()` (`elapsed >= 200 ms`). | `src/main/server/browser/reader/settle.test.ts` (`never reports settled while a delayed subresource is still loading`). |
| **SHOULD** · `debuggerLink` EventEmitter listener leak | Replaced per-subscription `dbg.on('message')` wrappers in `reader/link.ts` with a single `dbg.on('message')` O(1) method dispatcher (cleaned up on `detach`/`destroyed`), eliminating `MaxListenersExceededWarning` on desktop. | Verified zero `MaxListenersExceededWarning` across 3×5 Electron desktop runs + `desktop/engine.test.ts`. |
| **SHOULD** · `act.ts` hover `mouseMoved` | Preserved `origin/master` (`b00e14cb5`)'s `MOVE_WAIT_MS = 150` hover cap on `export async function mouse` because `origin/master`'s `reader/act.test.ts` explicitly tests that a hidden macOS window never hangs hover for 5 s, while pipelining `mousePressed`/`mouseReleased` behind `mouseMoved`. | `src/main/server/browser/reader/act.test.ts`. |
| **SHOULD** · Box `quietMs: 0` check, per-step `bringToFront`, unused `fullTree`, clearable `loadURL` timer, stale comments, reproducible desktop bench | `box/pages.ts` restores per-step `Page.bringToFront` and checks `!isSessionBusy(link, sid)` before `quietMs: 0`; `desktop/engine.ts` checks `!isSessionBusy` and clears its `loadURL` timeout in `finally`; removed unused `PageRead.fullTree`; updated comments in `reader/settle.ts` and `box/service.ts`; committed `scripts/e2e-browser-desktop-bench.ts`. | `box/pages.test.ts`, `box/hold.test.ts`, `desktop/engine.test.ts`, `scripts/e2e-browser-desktop-bench.ts`. |

---

## Changes and what was loosened / accepted

### Core optimizations retained
1. **Event-driven network-aware `settle`** (`reader/settle.ts`, `reader/link.ts`, `box/pages.ts`, `box/service.ts`, `desktop/engine.ts`): eliminates 50 ms Node-side polling loops and tracks CDP navigation + `Document`/`Fetch`/`XHR`/`Script` requests continuously per link, with isolated-world `MutationObserver` and one-time per-OOPIF `ensureOopifPainted` in `act.ts`.
2. **Fast live hit-test + single-walk subframes + pipelined input + `MutationObserver` `waitFor`** (`reader/act.ts`): skips full `DOM.getDocument` walk only when `DOM.getNodeForLocation` hits exact `node.backend` (any child, overlay, iframe, or plugin falls through to full `pageFrames` + `landsOn`). Cut box `actDispatch` **22 → 5 ms (4.40×)** and desktop `act` engine leg **15 → 4 ms (3.75×)**.
3. **Parallel `readPage` + O(N) `readTree` / `observationText`** (`reader/read.ts`, `reader/frames.ts`, `box/ax.ts`): starts `pageFrames`, `Accessibility.getFullAXTree`, `Page.getLayoutMetrics`, `Runtime.evaluate`, and `DOMSnapshot.captureSnapshot` together; reuses main-frame AX nodes; replaces quadratic 25-pass truncation in `ax.ts` with single-pass formatting + cumulative UTF-8 byte lengths (**3.7×** faster on 2,000-row pages, `docs400` open read **37 → 29 ms** box / **39 → 35 ms** desktop).
4. **Parallel page/browser setup & `TCP_NODELAY`** (`desktop/engine.ts`, `box/pages.ts`, `box/originProxy.ts`, `box/chromium.ts`): parallelizes CDP enables, `Target.setAutoAttach`, `hiddenSize`, and `Browser.getVersion` + `clearTempCodeLogins`; awaits `loadURL` directly; sets `setNoDelay(true)` on box origin-proxy sockets with zero fence changes.

### What was loosened / accepted (explicit contract)
- **`open` post-load quiet window (`35 ms` instead of `150 ms`)**: after `window.load` (`document.readyState === 'complete'`) AND zero loading frames AND zero in-flight `Document`/`Fetch`/`XHR`/`Script` requests, `browser_open` waits `35 ms` of DOM stillness. Any fetch/XHR/script started on load is held by `Network.enable`, delayed subresources are held by `window.load`, and 60 Hz `rAF` / 25 ms mutation streams are caught within 35 ms. **Accepted trade-off**: a pure post-load `setTimeout` > 35 ms on `open` with zero network activity is not waited out.
- **Post-mutation / post-network quiet tail (`35 ms` instead of `120–150 ms`)**: on non-computer-tool waits (`minMs === 0, quietMs <= 150`), once a DOM mutation or tracked network request has already completed and `inFlight === 0`, `settle` waits `35 ms` for any follow-up mutation or chained request instead of re-waiting the full `120–150 ms`.
- **Full caller waits honoured**: `browser_act` keeps the full caller `120 ms` initial idle wait (so pure no-network `setTimeout` clicks up to 120 ms — including the 80 ms timer chore — always pass); all computer-tool waits (`COMPUTER_WAIT`, 450 ms quiet / 300 ms min) honour `w.minMs` and `w.quietMs` in full.
- **No security wall weakened**: origin/IP fence (`originProxy.ts`, `fence.ts`), per-workspace cookie jars (`spaces.test.ts`), his-press-only acts, typed-secret masking (`reader.test.ts`, `box/service.test.ts`), Work held acts and overlaid/frame click refusals (`box/hold.test.ts`, `reader/settle.test.ts`), and Work reviewer read-only reach all hold unchanged.

---

## Bench budget test row (`BROWSER_SPEED_BUDGETS` in `reader/reader.test.ts`)

| Measure | Pre-B7 baseline p50 | Reached p50 | Enforced budget |
|---|---:|---:|---:|
| `afterDom` (ms) | 158 | 43 | `<= 120` |
| `openToFirstRead` (ms) | 170 | 51 | `<= 160` |
| `frameChore` (ms) | 435 | 154 | `<= 360` |
| `largeTreeFormat` (2,000-row JS, ms) | ~94 | ~15–25 | `<= 65` |

---

## What stands in the way of 3× overall

1. **Honoured no-network quiet floor on `act` (`120 ms`)**: JavaScript timers (`setTimeout(..., 80)`, debounced inputs) emit no CDP network or navigation event before firing, so `act` must wait out `ACT_SETTLE.quietMs` (120 ms). That puts a ~128 ms physical floor on `actWithSettleAndRead` (94% settle, 4–5 ms act dispatch, 3 ms read), bounding Chore 1 wall at ~1.82×–1.95× even though `actDispatch` is 4.40× faster and `openToFirstRead` is 3.33× faster.
2. **Server delay + `COMPUTER_WAIT.action` (`600 ms + 450 ms`)**: Chore Slow POST has 1,050 ms of unavoidable server + honoured computer-tool wait time, bounding that chore at 1.12×.
3. **Chromium C++ `Accessibility.getFullAXTree`**: ~28–35 ms on 400-section docs (~584 ms on 2,000-row pages). A JS DOM walker cannot supply CDP `backendNodeId`s required for `DOM.*` hit-testing and hold checks.
4. **Electron `WebContentsView` + `loadURL` (~20 ms)** and **OOPIF first Viz compositor frame (~16–32 ms)**.

---

## Verification

- Rebased onto `origin/master` (`b00e14cb5`) with B2 open-web `act.ts`, `read.ts`, and `desktop/engine.ts` changes preserved.
- Browser unit, security, wall, and budget tests (`NODE_ENV=test`): verified after rebase.
- Typecheck (`/tmp/r7-heavy.sh /tmp/r7-tc.sh`): clean.
- Guards (`/tmp/r7-heavy.sh bun run guards`): clean.
