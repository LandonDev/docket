#!/usr/bin/env bun
/**
 * The renderer's first-paint budget, checked after every `electron-vite
 * build` (package.json `build`, the release gate in scripts/release.ts):
 *
 *   1. the index chunk plus everything it imports statically (what a launch
 *      parses before the rail paints) stays under BUDGET_BYTES;
 *   2. none of the lazy surfaces (surfaces/chunks.ts) is in that closure — a
 *      static import from the main chunk would silently fold a chunk back in
 *      long before the budget noticed; and nothing of Work is (`WORK_NEVER_IN_ENTRY`):
 *      with the Work switch off the app is the code app, so its first paint
 *      carries no Work screen, no Work wire type's schema and no part of the
 *      Work contract. scripts/entryGraph.test.ts holds the same two lists on
 *      the source, with no build;
 *   3. no chunk renders a string tag that is not an HTML or SVG element (or a
 *      custom element): the React Compiler inlines a lowercase component
 *      alias into the JSX tag (`jsx("current")`), which mounts an empty DOM
 *      element only the built bundle shows.
 *
 * Reads out/bundle-map.json (the bundleMap plugin in electron.vite.config.ts)
 * and out/renderer/assets/*.js.
 * `bun scripts/bundle-map.ts` prints the map when this fails.
 *
 *   bun scripts/check-bundle-size.ts            # check
 *   bun scripts/check-bundle-size.ts --print    # the numbers, no verdict
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { entryChunk, groupOf, loadBundleMap, staticClosure, type BundleMap } from './bundle-map'

/** Measured 2026-10-21 after the split: 4.56 MiB for the closure (8.07 MiB
 *  before). 5 MiB leaves room for ordinary growth of the surfaces that belong
 *  in the first paint (about 10%), not for a chunk-sized regression: xterm
 *  alone is 0.3 MiB, CodeMirror 0.8, recharts 0.9. */
// 16 KiB of headroom over 5 MiB (2026-10-23): the empty-transcript fix landed at 5120.7 kB; move a surface out of the entry to win it back.
// 2026-10-27: the UI standard's Base UI primitives stay out of the first paint
// (the dialog every Modal rides too since 2026-12-07, with the confirm): the tooltip loads its primitive on the
// first hover or in the idle slot (components/ui/tooltip.tsx), the menus ride
// menuChunk, every select selectChunk (components/lazy-select.tsx), sonner the
// toaster's, the right panel its own. Measured 5,643.9 kB with everything in the entry.
// 2026-11-02: UI-13 took the entry to 5,140.8 kB; the select leaving it brought it to 5,062.2 kB.
// 2026-11-05: the menus and popovers drawn by their parts (components/ui/lazy-menus.tsx) took
// Base UI's menu and popover out of it: 5,135.3 kB to 4,891.7 kB.
// 2026-11-26: the entry stood at 5,128.5 kB of 5,136; the sound engine and the table of character names
// left it (the performance sweep, .temp-code/plans/landed/PERF-docket.md). Later that day remark-gfm's writing
// half left it too: 5,135.8 kB to 5,098.2 kB with the pass's rail and picker work in.
// 2026-12-10: R2-3 took the markdown renderer (streamdown, unified, micromark, the hast and mdast trees) out of
// it, with plain text painted without it, and made every chunk ASCII: 4,607 kB to 4,035 kB, budget 4 MiB.
// The next lever is minifying the renderer (2,050 kB measured), which the badJsxTags scan would have to follow.
export const BUDGET_BYTES = 4 * 1024 * 1024

/** Module ids (suffixes, matched against the end of the id) that must never
 *  be in the entry chunk's static closure. */
export const NEVER_IN_ENTRY = [
  // The words that say an expected time, and the strip's finish that draws them (threadFinishChunk): a thread's
  // strip, the board and the Masters page load them with their own chunks.
  'src/shared/etaWords.ts',
  'src/renderer/src/surfaces/threads/ThreadFinish.tsx',
  // packages
  'node_modules/@xterm/xterm/lib/xterm.mjs',
  'node_modules/@codemirror/view/dist/index.js',
  'node_modules/@codemirror/state/dist/index.js',
  'node_modules/@codemirror/merge/dist/index.js',
  'node_modules/recharts/es6/index.js',
  'node_modules/qrcode/lib/browser.js',
  'node_modules/@tanstack/virtual-core/dist/esm/index.js',
  // Every select rides selectChunk (components/select-body.ts); the composer's pickers draw a cold trigger until it lands.
  'node_modules/@base-ui/react/select/root/SelectRoot.mjs',
  'src/renderer/src/components/ui/select.tsx',
  'src/renderer/src/chrome/composerSelects.tsx',
  // motion's layout projection and drag: a first-paint element is motion/lite.tsx's (`m` with domAnimation), and
  // `motion/react` is aliased to framer-motion so a lazy chunk's `motion.*` stays in that chunk (electron.vite.config.ts).
  'node_modules/motion-dom/dist/es/projection/node/create-projection-node.mjs',
  'node_modules/framer-motion/dist/es/gestures/drag/VisualElementDragControls.mjs',
  // Schemas the first paint's readers no longer reach: their plain values are rulesValues.ts and
  // computer/protocolValues.ts (the Work performance pass, docs/agents/work-perf.md).
  'src/shared/rules.ts',
  'src/shared/computer/protocol.ts',
  'src/shared/computer/descriptions.ts',
  'src/shared/computer/confirmSchema.ts',
  // The Mac bridge's wire contract and what it imports (hostFacts.ts, contract-macjobs.ts): the renderer reads
  // the held row's words from macBridgeHeld.ts and the rest as types (2026-12-10: 5,140.4 kB over the budget).
  'src/shared/contract-macbridge.ts',
  'src/shared/hostFacts.ts',
  // The full capability table imports every Work contract (333 kB); first paint asks lib/linkMayCore.ts (D5).
  'src/shared/capabilities.ts',
  // surfaces
  'src/renderer/src/surfaces/SettingsView.tsx',
  'src/renderer/src/surfaces/AliaxPagesView.tsx',
  'src/renderer/src/surfaces/DiffPane.tsx',
  'src/renderer/src/surfaces/DiffBody.tsx',
  'src/renderer/src/surfaces/ReviewCard.tsx',
  'src/renderer/src/surfaces/FileEditor.tsx',
  'src/renderer/src/surfaces/editorSearch.ts',
  'src/renderer/src/surfaces/editorGit.ts',
  'src/renderer/src/surfaces/TerminalView.tsx',
  'src/renderer/src/surfaces/threads/ResearchView.tsx',
  'src/renderer/src/surfaces/threads/ImplementationView.tsx',
  'src/renderer/src/surfaces/threads/PlanView.tsx',
  'src/renderer/src/surfaces/threads/OrchestrationView.tsx',
  'src/renderer/src/surfaces/HtmlRenderFrame.tsx',
  'src/renderer/src/surfaces/MediaViewer.tsx',
  'src/renderer/src/surfaces/ReleaseNotesSurface.tsx',
  'src/renderer/src/chrome/Lightbox.tsx',
  // The composer's slash and @ menu rides commandMenuChunk, mounted once the composer first has matches.
  'src/renderer/src/chrome/CommandPopover.tsx',
  // A review's and a gate's notice ride reviewChunk (transcript/NoticeRow.tsx), warmed with the first thread's.
  'src/renderer/src/surfaces/ReviewCard.tsx',
  'src/renderer/src/surfaces/GateCard.tsx',
  // Every menu, context menu and popover body rides menuChunk (chrome/menuRows.tsx); the
  // first paint draws a menu by its parts through components/ui/lazy-menus.tsx.
  'src/renderer/src/chrome/menuBody.tsx',
  // The context meter's popover body rides it too (the meter's ring and percent are the first paint's).
  'src/renderer/src/chrome/ContextBreakdown.tsx',
  // The Accounts page's bones are its chunk's: the window's fallback draws the rows alone (surfaces/SurfaceSkeleton.tsx).
  'src/renderer/src/aliax/views/accounts/usageSkeleton.tsx',
  'node_modules/@base-ui/react/menu/root/MenuRoot.mjs',
  'node_modules/@base-ui/react/popover/root/PopoverRoot.mjs',
  'src/renderer/src/components/ui/dropdown-menu.tsx',
  'src/renderer/src/components/ui/popover.tsx',
  'src/renderer/src/chrome/CustomizeGroupDialog.tsx',
  // The action-opened dialogs ride dialogsChunk (chrome/dialogs.ts), the changelog parser releaseNotesChunk.
  'src/renderer/src/chrome/ProjectDialogs.tsx',
  'src/renderer/src/chrome/ThreadDefaultsDialog.tsx',
  'src/renderer/src/chrome/PreambleDialog.tsx',
  'src/renderer/src/chrome/RemoteFolderDialog.tsx',
  'src/renderer/src/chrome/WhatsNewDialog.tsx',
  'src/renderer/src/chrome/ThreadBatchDialog.tsx',
  'src/renderer/src/chrome/GoalDialogBody.tsx',
  'src/renderer/src/chrome/AwayReviewDialog.tsx',
  'src/renderer/src/chrome/AwayReturn.tsx',
  'src/renderer/src/lib/releaseNotesParse.ts',
  // The rail's virtualizer rides virtualChunk; the rail lists its cards plainly until it lands.
  'src/renderer/src/chrome/railVirtualRows.tsx',
  // The message list's rows ride messageListChunk; the first paint carries its chevron alone.
  'src/renderer/src/surfaces/TranscriptOutlineList.tsx',
  'src/renderer/src/chrome/JumpList.tsx',
  'src/renderer/src/aliax/pages.tsx',
  // A page's components ride the pages that draw them; the skeleton reads its frame from components/pageLayout.ts.
  // A thread's options ride threadTuneChunk (the chooser's tune view, the thread menu's Options… dialog).
  'src/renderer/src/components/page.tsx',
  'src/renderer/src/chrome/ThreadTune.tsx',
  // A code draft's type switch rides draftTypeChunk (2026-12-06: it took the closure 3.0 kB over).
  'src/renderer/src/chrome/DraftType.tsx',
  // The confirm's dialog rides dialogsChunk and its queue stays (chrome/confirmQueue.ts): it was the last first-paint
  // holder of Base UI's dialog, so Modal and components/ui/dialog.tsx left with it (2026-12-07, 5,126.2 to 4,971.6 kB).
  'src/renderer/src/chrome/ConfirmDialog.tsx',
  'src/renderer/src/chrome/Modal.tsx',
  'src/renderer/src/components/ui/dialog.tsx',
  // The thread banners ride threadBannersChunk (paused, failed, stale watches: rare, and a beat late is fine).
  'src/renderer/src/chrome/ThreadBanners.tsx',
  // The setup link rides setupHostChunk (the Allow notice, the first screen) and setupChunk (the dialog).
  'src/renderer/src/chrome/ComputerAllowToasts.tsx',
  'src/renderer/src/surfaces/setup/SetupHost.tsx',
  'src/renderer/src/surfaces/setup/SetupFirstRun.tsx',
  'src/renderer/src/surfaces/setup/setupFlow.ts',
  'src/renderer/src/surfaces/setup/UseSetupLink.tsx',
  'src/renderer/src/surfaces/settings/hosts/computersText.ts',
  'src/renderer/src/lib/devicesClient.ts',
  // The transcript reads a computer call's lines from computer/stepLines.ts, not the tools' schemas.
  'src/shared/computer/tools.ts',
  // The checkpoint strip rides sessionReviewChunk: it draws nothing until its host has answered.
  'src/renderer/src/chrome/SessionReview.tsx',
  // Talking to a thread past the plain send rides talkChunk (surfaces/talk.ts): what an unread steer waits for,
  // a master's Also send to and its line. The first paint keeps the steer's one word and the `+` menu's parts.
  'src/renderer/src/surfaces/transcript/SteerWords.tsx',
  'src/renderer/src/surfaces/transcript/steerWait.ts',
  'src/renderer/src/chrome/AlsoSend.tsx',
  'src/renderer/src/lib/alsoSend.ts',
  // Send to thread… and Report to Docket ride it too: the first paint keeps a message's menu rows and the door
  // (lib/sendToThreadPort.ts); the picker, its list and the send land with the first press.
  'src/renderer/src/chrome/SendToThread.tsx',
  'src/renderer/src/lib/forward.ts',
  'src/renderer/src/surfaces/transcript/ForwardedQuote.tsx',
  // The sound engine is asked for at the first idle moment (lib/sounds.ts), and the table of character
  // names is the parse worker's alone: the window decodes `&amp;` through the document (lib/decodeNamed.ts).
  'node_modules/cuelume/dist/audio/engine.js',
  'node_modules/character-entities/index.js',
  // The window only reads markdown: remark-gfm's writing half is aliased away (lib/remarkGfmRead.ts).
  'node_modules/mdast-util-to-markdown/lib/index.js',
  // A block's HTML is parsed a second time only when it has some: rehype-raw is aliased to lib/rehypeRawLazy.ts,
  // and parse5 is the parse worker's, the window's as a chunk asked for at the first streaming block with HTML.
  'node_modules/hast-util-raw/lib/index.js',
  'node_modules/parse5/dist/parser/index.js',
  'node_modules/entities/dist/esm/decode.js'
]

/** Packages that must stay out of the entry whole, any file of theirs. zod: the first paint reads
 *  the wire's types and its zod-free leaves (shared/awayKinds.ts, hostOrderRules.ts, linkHomes.ts …), never
 *  a schema. sonner: a first-paint module toasts through `loadToast` (components/ui/toaster.tsx). */
export const PACKAGES_NEVER_IN_ENTRY = ['node_modules/zod', 'node_modules/sonner']

/** The markdown renderer rides a chunk of its own (surfaces/markdownBody.ts): streamdown, marked, and the unified
 *  stack, any package whose name starts with one of these. Plain prose draws without it (`plainParagraphs`). */
export const MARKDOWN_NEVER_IN_ENTRY = [
  'node_modules/streamdown',
  'node_modules/marked',
  'node_modules/unified',
  'node_modules/micromark',
  'node_modules/mdast-',
  'node_modules/hast-',
  'node_modules/remark-',
  'node_modules/rehype-',
  'src/renderer/src/lib/markdownPipeline.ts',
  'src/renderer/src/surfaces/AgentMarkdownBody.tsx'
]

/**
 * Work stays out of the first paint whole (docs/agents/work.md "The first
 * paint"): any module whose id holds one of these. The renderer's Work
 * screens are lazy chunks; `src/shared/work` and the contract mount are
 * zod schemas a first-paint module needs only as types (`import type`), and
 * a row is read by its own field (`session.scope === 'work'`).
 */
export const WORK_NEVER_IN_ENTRY = ['src/renderer/src/work/', 'src/shared/work/', 'src/shared/contract-work', 'node_modules/work-kit/']

/** The rule a module in the first paint breaks, or null: a lazy surface's own module, or anything of Work. */
export function entryLeak(id: string): string | null {
  return (
    NEVER_IN_ENTRY.find((suffix) => id.endsWith(suffix)) ??
    PACKAGES_NEVER_IN_ENTRY.find((pkg) => id.includes('node_modules/') && groupOf(id) === pkg) ??
    MARKDOWN_NEVER_IN_ENTRY.find((part) => (part.startsWith('node_modules/') ? groupOf(id).startsWith(part) : id.endsWith(part))) ??
    WORK_NEVER_IN_ENTRY.find((part) => id.includes(part)) ??
    null
  )
}

/** Every HTML and SVG element name, lower-cased (SVG is matched case-insensitively,
 *  so `foreignObject` and `linearGradient` pass). */
export const KNOWN_TAGS = new Set(
  (
    // HTML
    'a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col ' +
    'colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 ' +
    'h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta ' +
    'meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search ' +
    'section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead ' +
    'time title tr track u ul var video wbr ' +
    // SVG
    'svg animate animatemotion animatetransform circle clippath defs desc ellipse feblend fecolormatrix ' +
    'fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight fedropshadow ' +
    'feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology feoffset ' +
    'fepointlight fespecularlighting fespotlight fetile feturbulence filter foreignobject g image line lineargradient ' +
    'marker mask metadata mpath path pattern polygon polyline radialgradient rect set stop switch symbol text textpath ' +
    'tspan use view ' +
    // MathML roots KaTeX renders
    'math semantics mrow mi mn mo ms mtext annotation ' +
    // Vendor: parse5's fragment parser makes a placeholder node with createElement("documentmock").
    'documentmock ' +
    // Electron's guest page: a live Office file's `<webview>`, made by document.createElement (work/office/live/layer.ts).
    'webview'
  ).split(' ')
)

const TAG_CALL = /\b(?:jsxs?|createElement)\("([^"]+)"/g

/** The string tags in `source` that are neither a known element nor a custom
 *  element (a name with a dash). A name with a namespace prefix (pdf.js's own
 *  `svgFactory.createElement("svg:line")`) is a DOM call, never JSX: a
 *  component binding cannot hold a colon. */
export function badJsxTags(source: string): string[] {
  const bad = new Set<string>()
  for (const [, tag] of source.matchAll(TAG_CALL)) {
    if (!tag.includes('-') && !tag.includes(':') && !KNOWN_TAGS.has(tag.toLowerCase())) bad.add(tag)
  }
  return [...bad]
}

/**
 * Vendor builds whose own code passes "svg:rect" and the like to their own
 * `createElement`: pdf.js's SVG factory makes its annotation icons with
 * `svgFactory.createElement("svg:line")`, which is no JSX and renders no DOM
 * tag. A chunk is passed over only when such a build is the whole of it, so
 * any code of ours bundled beside it is still read (milestone 33). The app
 * loads the legacy build (work/pdf/engine.ts says why); both are named.
 */
const VENDOR_STRING_TAGS = ['node_modules/pdfjs-dist/build/pdf.mjs', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs']

function vendorOnly(map: BundleMap, file: string): boolean {
  const row = map.chunks[`assets/${file}`]
  if (!row || row.type !== 'chunk') return false
  const ids = Object.keys(row.modules)
  return ids.length > 0 && ids.every((id) => VENDOR_STRING_TAGS.some((vendor) => id.endsWith(vendor)))
}

/** Each renderer chunk under `dir` with the bad tags it renders, and whether a character in it is past ASCII. */
export function scanAssets(dir = resolve('out/renderer/assets')): { file: string; tags: string[]; wide?: boolean }[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((file) => {
      const code = readFileSync(join(dir, file), 'utf8')
      // eslint-disable-next-line no-control-regex
      return { file, tags: badJsxTags(code), wide: /[^\x00-\x7f]/.test(code) }
    })
    .filter((r) => r.tags.length > 0 || r.wide)
}

export type Verdict = { ok: boolean; closureBytes: number; chunks: string[]; leaked: string[]; badTags: string[]; lines: string[] }

export function checkBundle(map = loadBundleMap(), budget = BUDGET_BYTES, assets = scanAssets()): Verdict {
  const [entryFile] = entryChunk(map)
  const closure = staticClosure(map, entryFile)
  const closureBytes = closure.reduce((n, f) => n + map.chunks[f].bytes, 0)
  const leaked: string[] = []
  for (const file of closure) {
    const row = map.chunks[file]
    if (row.type !== 'chunk') continue
    for (const id of Object.keys(row.modules)) {
      const hit = entryLeak(id)
      if (hit) leaked.push(`${hit === id || id.endsWith(hit) ? hit : `${id.slice(id.indexOf(hit))} (Work: ${hit})`} (in ${file})`)
    }
  }
  const lines = [
    `entry closure: ${(closureBytes / 1024).toFixed(1)} kB over ${closure.length} chunk(s); budget ${(budget / 1024).toFixed(1)} kB`,
    ...closure.map((f) => `  ${(map.chunks[f].bytes / 1024).toFixed(1).padStart(8)} kB  ${f}`)
  ]
  if (closureBytes > budget) lines.push(`FAIL: the first-paint closure is over budget by ${((closureBytes - budget) / 1024).toFixed(1)} kB`)
  for (const l of leaked) lines.push(`FAIL: ${l} is in the entry chunk; a static import pulled a lazy surface or a part of Work back in`)
  const badTags: string[] = []
  for (const { file, tags } of assets) {
    if (vendorOnly(map, file)) continue
    for (const tag of tags) {
      badTags.push(`${file}: ${tag}`)
      lines.push(`FAIL: ${file} renders "${tag}" as a DOM tag; a lowercase component binding was inlined into JSX (React Compiler)`)
    }
  }
  // V8 holds a script with one character past Latin-1 two bytes a character: every chunk is ASCII (asciiOutput).
  const wide = assets.filter((a) => a.wide).map((a) => a.file)
  for (const file of wide) lines.push(`FAIL: ${file} holds a character past ASCII; asciiOutput (scripts/lib/asciiOutput.ts) escapes them`)
  const ok = closureBytes <= budget && leaked.length === 0 && badTags.length === 0 && wide.length === 0
  return { ok, closureBytes, chunks: closure, leaked, badTags, lines }
}

if (import.meta.main) {
  const verdict = checkBundle()
  for (const line of verdict.lines) console.log(line)
  if (process.argv.includes('--print')) process.exit(0)
  if (!verdict.ok) {
    console.log('bun scripts/bundle-map.ts lists what the entry chunk holds')
    process.exit(1)
  }
  console.log('bundle ok')
}
