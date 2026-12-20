# Browser B4: sign in with 1Password — hand-off

Branch `r7-browser-b4`, on the browser's landed commit `3afdfba34`. My code is ported onto it as one commit (the
nineteen before it, squashed: the browser's tool names moved to `shapes.ts`, so the two tools' shapes moved there too,
and the sign-in need moved into the shared `threadNeed.tsx`), then the second look's two fixes, then the pictures. Built on his MacBook Pro with no 1Password touched.
**It lands off**: his switch in Settings › Computer use, off by default, and never on the box or a PC.

## What changed

- **Keys broker** (`src/main/keys/`): `broker.ts` lists items by title, username, saved sites and vault, never a
  secret, and reveals one item only for an approved fill; errors become fixed sentences. `onePassword.ts`: the `op`
  CLI, two fixed paths, fixed arguments, one account named in every call, a bare environment, each call on a
  pseudo-terminal of its own that only main holds (`runOnPty`). `standIn.ts`: made-up items. `grants.ts`: Once,
  For an hour, `always` known and refused. `asks.ts`: the card's asks, Touch ID before Allow. `scrub.ts`, `site.ts`,
  `setting.ts` (his switch), `hooks.ts`.
- **Tools** (`browser/tools.ts`, `bridgeTools.ts`): `keys_list {query?}`, `browser_sign_in {page?, item}`, listed and
  taken only while the switch is on and the pages are on this computer, and never for a fenced thread (B2's
  `browserBarred`: no browser tool at all). A reviewer gets neither. Every browser answer
  passes `SecretBook.scrub`.
- **The fill** (`browser/signIn.ts`, `desktop/engine.ts signInTool`): the site check before any card, the card, the
  grant used inside the page's queue, the fill, the clear, the taint.
- **The card**: a band under the pane's bar (`SignInAsk.tsx`), and the thread's need on its row and the line above its
  composer, "Sign-in waits" (`lib/threads/signInNeed.ts`, `activity.ts`, `WorkingStrip.tsx`). Main's IPC
  `keys-view:*` (`browserViews.ts`, preload `tcBrowser.*SignIn*`). The switch's row (`surfaces/settings/Computer.tsx`,
  `lib/settings/map.ts` `computer.signIn`).
- **Fences**: `op` on `ALWAYS_ASK`; `.config/op` and `.op` on `CREDENTIAL_PATHS` (`remote/macBridgeRules.ts`).
- **Docs**: `docs/agents/browser.md` "Sign in with 1Password", DESIGN.md "The browser pane". Proof script:
  `scripts/browser-proof/signin-headless.ts`.

## Fixes after the second look (council 9, security 8)

1. **A rebuilt field.** Every page whose top frame loaded no new document after the last value went in is held,
   whatever the clear reports: a framework may rebuild the field as a new node that holds the value. A held page
   answers a thread's reads, finds, looks, logs and acts with the hold, until `browser_open` loads it again. Tests:
   `signIn.test.ts` "holds a page whose top frame loaded nothing after the fill…", `signIn.engine.test.ts` "leaves a
   thread no way to read the password back…" (the form rebuilds its password field after a failed submit).
2. **A thread's own server.** No page on this computer is ever filled: loopback, `*.localhost`, its own addresses and
   its own name, bare and as `.local`. The exact-origin rule stays for other hosts on his networks. Test:
   `site.test.ts` "never fills a page on this computer…" (`http://localhost:3000` against an item saved for
   `http://localhost:3000` is refused). The headless proof served its fixtures on localhost, so as it stands it is
   now refused by this rule. Running it again needs an https fixture under its own name: left for the next release.

## Fixes after review (the review of 2026-12-19: security 6, council 8)

1. **Read-back out of the field.** When a fill ends, whatever the outcome, every field a value went into is emptied
   through the element's own value setter (a framework's state follows). A thread's step on a filled field is
   refused. A page whose filled field kept its value tells the thread nothing until it loads another page. The scrub
   dots out any run of six characters of a kept value of eight or more. Tests: `signIn.test.ts` "empties every
   field…", `signIn.engine.test.ts` "leaves a thread no way to read the password back…" (the review's attack: the
   page stays, show-password, End, Backspace, read: no six-character piece of the password in the answer),
   "tells the thread nothing of a page whose filled field kept its value", `scrub.test.ts` "dots out a long piece".
   Headless Chromium: a form that stays after its submit, with a show-password control, is left empty.
2. **The press wall.** Gone. Allow once and For an hour wait for `systemPreferences.promptTouchID("sign in to <site>
   with “<item>”")` in main, after the window check. Where `canPromptTouchID()` is false nothing is allowed
   (`NO_TOUCH_ID`), with no fallback to the press. A cancelled Touch ID leaves the band as it was, with no toast.
   Not now needs none. Test: `grants.test.ts` "waits for Touch ID in main before Allow…".
3. **`op`'s session.** Each `op` runs on a pseudo-terminal of its own (node-pty), held by main alone and ended with
   the call, with the fixed environment. No thread has that tty, and no approval outlives the call. Test:
   `broker.test.ts` "runs op on a terminal of its own…", which also checks the module has no bare-pipe way to run
   anything. **The real proof is his** (steps below).
4. **Form encodings.** The scrub now catches the form encoding (`URLSearchParams`, both space forms), `encodeURI`,
   each URL form encoded once more, and HTML escaping. The test value holds `!'()*~&<"` and a space. The review's
   own case passes: `x=stand-in+fern+7Qz%21w&`.
5. **Loopback.** (Since the second look: no page on this computer at all.) On loopback and his networks (10/8, 172.16/12, 192.168/16, 169.254/16, `.local`, `.lan`,
   `.home.arpa`, IPv6 local), only the exact saved origin, port written out, matches. `http://localhost:6006`
   against `http://localhost` is refused.
6. **Unseen card.** A waiting ask is the thread's need: the row's amber mark with "Sign-in waits", and the line
   above the composer with Show, which seats the page, unfolded, with the band. No new chip. Tests:
   `activity.test.ts`, `WorkingStrip.need.dom.test.tsx`, `signInNeed.dom.test.tsx`.

**The switch, as the master ruled:** Settings › Computer use › "Sign in with 1Password", "Needs 1Password and Touch
ID on this Mac.", off by default. Off, neither tool is listed (app server or bridge) and a call is refused. It is on
only on a Mac. On the box it stays off whatever the file says, until the box's browser profiles are out of other
threads' reach. Tests: `tools.test.ts` "offer sign-in with 1Password only while his switch is on…".

**SHOULDs done because each was a few lines:**
- the band's Signing in… state and its failed words;
- the username kept whole while the title is cut;
- two waiting asks per thread at most;
- typed values kept an hour, not a day;
- shared hosting and country suffixes refused;
- one `op` account named in every call, with its own words when there is none.

**Left for the next release:**
- Settings › Sign-ins, a grant list with Revoke (`GrantBook.list` and `revoke` are ready);
- the Windows Hello broker;
- the box's door (`keys.ask`);
- a full public suffix list in place of the pinned one;
- a held pty, so 1Password asks once per session rather than per call;
- the phone's press (B9).

## What a thread can newly reach (switch on)

- The titles, usernames, saved sites and vault names of his Login items. No secret.
- A card asking to sign one of its pages in with one item, on the site that page is on now.
- After his Touch ID: a page signed in to that site. The session lands in the workspace's jar, so its threads can act
  there as him, as with any sign-in he makes by hand.
- Never a value, a cookie, storage, a picture of a filled page, a filled field, or a way to answer the card.

## Walls and rules (each a refusal in code with a test)

- The site comes from Electron, is checked against the item before any card, and a mismatch is refused (`site.ts`;
  `site.test.ts`; engine "refuses an item for one site while another site is open"). Covered: https only, subdomains
  only, punycode, the trailing dot, ports, IPs, local origins exact, shared suffixes refused.
- The debugger's top origin must equal Electron's. The page must still be on the approved site. A form in a frame of
  another origin gets nothing (`signIn.test.ts`; headless "framed from another origin").
- Before each value: script paused in every frame, no navigation since the check, origins read again, the field
  holding the keyboard (`signIn.test.ts`; headless "focus thief"). Values go in only by `Input.insertText`.
- Hidden decoy fields are skipped. A one-time code comes only from the item's own authenticator. At most three pages
  of one sign-in.
- After the fill: fields emptied, steps on them refused, a page that kept a value held, no picture (`signIn.test.ts`,
  `signIn.engine.test.ts`).
- The card: his window only, focused, then Touch ID for Allow. Never Away, Full access, a thread, a master,
  tc-local, a key or another computer; the phone only after Face ID (`grants.test.ts`, engine "stays on his card…").
- Grants are per thread, item and exact site. Once means one fill; an hour means an hour; Always is refused. A Not
  now holds the same ask off his card for an hour. Asks: two per thread, eight in all (`grants.test.ts`).
- The scrub covers every form listed under fix 4, plus any six-character piece. The planted-secret test greps every
  answer, the journal, every push, the card, the grants and every console line (`signIn.engine.test.ts`).
- `op`: on a pty of its own, fixed arguments and environment, an id that cannot be a flag, nothing quoted back
  (`broker.test.ts`). `op` and its folders always ask through the Mac bridge (`macBridgeRules.test.ts`).
- The switch is off by default, never on the box or a PC, and far calls never take the tools (`tools.test.ts`).

What it cannot stop: once the value is in the field, the true site's own script can read it. Prompt injection stays
unsolved: a steered thread can act as him on a site it is signed in to.

## What I proved

- The touched test files all pass (see the reply for counts).
- Headless Chromium (chrome-headless-shell 1248, made-up loopback pages, the stand-in item, exact origin):
  - the true form signs in: typed with script paused, heard by the page's listeners, submitted;
  - the focus thief is beaten, and its decoy stays empty;
  - a form that stays after its submit is left empty;
  - a form framed from another origin is refused, with nothing typed.
- Pictures from `ui:preview`, dark and light at 1440, 864 and 400: the band waiting, the long site, Signing in…, the
  failed words, narrow.

## What I did not prove

- **The real 1Password, the pty's session and Touch ID.** All need his Mac and his finger (below).
- **Electron's own debugger.** Unproven: whether `Emulation.setScriptExecutionDisabled` is taken on an out-of-process
  frame's session there. If not, the fill types nothing on pages with a cross-site frame (it fails closed).
- **The band and the need line in a live window.** For the mini, in an isolated proof instance with
  `TEMP_CODE_BROWSER_PROOF=1 TEMP_CODE_KEYS_STAND_IN=1 TEMP_CODE_KEYS_STAND_IN_SITE=http://localhost:<site a's port>`:
  1. Run `browser_open {"port":<a>,"path":"/signin"}`, then `browser_sign_in {"item":"standin00000000000000shop1"}`.
  2. Picture the band, the row ("Sign-in waits") and the need line.
  3. Press Allow once: Touch ID asks. The mini has no sensor, so it must say "This Mac can't ask Touch ID" and allow
     nothing.
  4. Press with `osascript` System Events while someone types in the composer: the band must stay up.
  5. `sqlite3` the jar's `Cookies` file: it must show `encrypted_value` only.

## His steps to try it (his Mac, his Touch ID)

1. Run `brew install 1password-cli` (it lands at `/opt/homebrew/bin/op`).
2. In 1Password, Settings → Developer, turn on "Integrate with 1Password CLI".
3. Make a test Login item with an https website saved.
4. In Docket, Settings › Computer use, turn on "Sign in with 1Password".
5. In One Docket, ask a thread: "open <that site's sign-in page> and sign in with 1Password".
6. Press Allow once on the band. Docket's Touch ID asks ("sign in to … with …"), then 1Password's own. The thread
   says signed in.
7. **The session check, at once after step 6.** In a thread's own shell (ask a thread to run them, or use Docket's
   terminal), run `/opt/homebrew/bin/op whoami` and then `/opt/homebrew/bin/op item list`. Each must ask him again
   in 1Password's prompt, or fail. Press Cancel on that prompt. If either answers with no prompt, the session leaks:
   turn the switch off and tell the master. B4 then moves to the SDK, or to a session signed out after each fill.
8. Check that the thread's transcript holds no password and that `browser_look` is refused on that page.
9. Tell the master how often Touch ID asked, and whether a page with ads or other embedded frames signed in.

## Decisions

- The `op` CLI first, not the SDK: no new package in a public repo, it works with Personal, and its list carries
  usernames.
- A site that does not match the item is refused with no card.
- The card is a band under the bar (no popover, so the page stays live), and the thread's need on its row and line.
- Allow waits for Touch ID in main, with no fallback where Touch ID cannot ask (the master's ruling over the review's
  fallback).
- `op` gets a fresh pty per call: safer than a held one, at the cost of 1Password asking each time.
- The switch hides both tools, not only `browser_sign_in`: `keys_list` alone serves nothing, and the default list
  stays at B2's 6,000-byte budget.
- Every thread's answers are scrubbed of every value typed on this computer, for an hour.
- The phone's press is a rule with no wire method until B9.

## Notes for the landing train

- Typecheck: `~/r7-ship/tc.sh` on the tip (see the reply).
- My commits touch B2's pane files (`BrowserSeat.tsx`, `index.ts`, `store.ts`, the preview), `tools.ts` and
  `bridgeTools.ts` by a few lines each. When B2 moves, those are where a rebase meets.
- Tests run with Electron as node (`ELECTRON_RUN_AS_NODE=1 …/Electron node_modules/vitest/vitest.mjs run …`).
