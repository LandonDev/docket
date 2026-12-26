/**
 * Types into a sheet's cells with real key events in real Chromium, every way a person does, and fails
 * when a value is not in its cell. usage: bun scripts/sheet-typing-guard.ts [--keep <dir>]
 *
 * The grid is work-kit's, as pinned: the app's canvas and the hosted page both mount it. From 1.0.402 to
 * 1.0.420 typing and pasting put nothing in any cell while Delete still worked (work-kit fe31298 made the
 * grid's mount inert while Univer set up its cell editor). No unit test could see it: jsdom has no
 * canvas, and the sheet tests hand in a fake grid. So the gate's commit tier runs this (scripts/gate.ts
 * `sheet-typing`), and a pin bump cannot land a grid nobody can type in.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { freePort, sleep } from './e2e-work-lib'
import { Window } from './journeys/lib/window'
import { chromiumForTests } from './lib/chromiumForTests'
import { moveIntoRunFolder } from './lib/testRunFolder'
import { typedIn } from './sheet-typing/typedIn'
import { chromePath, freshStylesheet } from './ui-preview'

const root = resolve(import.meta.dirname, '..')

/** The Chromium to drive: Playwright's headless shell on Linux, Chrome for Testing on a Mac. */
export function guardChromium(): string | null {
  const linux = chromePath()
  if (linux) return linux
  const app = chromiumForTests()
  return app ? join(app, 'Contents/MacOS/Google Chrome for Testing') : null
}

/** The page and its stylesheet, built from the pinned work-kit into `out`. */
async function build(out: string): Promise<void> {
  const page = await Bun.build({
    entrypoints: [join(root, 'scripts/sheet-typing/page.tsx')],
    outdir: out,
    target: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' }
  })
  if (!page.success) throw new AggregateError(page.logs, 'the guard page did not build')
  writeFileSync(join(out, 'host.css'), await freshStylesheet())
  writeFileSync(join(out, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./host.css"><link rel="stylesheet" href="./page.css">' +
    '<style>html,body,#root{margin:0;height:100%}</style></head><body class="bg-background text-foreground"><div id="root"></div>' +
    '<script type="module" src="./page.js"></script></body></html>\n')
}

/** A cell's value: exact, or (`within`) the cell's text whole with this letter added once, anywhere. */
interface Case { name: string; ref: string; want: string; within?: string }

async function main(): Promise<number> {
  moveIntoRunFolder()
  const { values } = parseArgs({ args: process.argv.slice(2), options: { keep: { type: 'string' } } })
  const chrome = guardChromium()
  if (!chrome) {
    console.error('No Chromium to type in: install one with bunx playwright install chromium-headless-shell (Linux) or chromium (Mac).')
    return 1
  }
  const out = values.keep ?? mkdtempSync(join(tmpdir(), 'sheet-typing-'))
  mkdirSync(out, { recursive: true })
  await build(out)
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => {
      const path = join(out, new URL(request.url).pathname)
      return path.startsWith(out) && existsSync(path) ? new Response(Bun.file(path)) : new Response('', { status: 404 })
    }
  })
  const port = await freePort()
  const profile = mkdtempSync(join(tmpdir(), 'sheet-typing-profile-'))
  const proc = spawn(chrome, [
    '--headless', '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: 'ignore' })
  const abort = new AbortController()
  const misses: string[] = []
  const passed: string[] = []
  try {
    const page = await Window.attach(port, abort.signal, (url) => url === 'about:blank', 1100, 700, 30_000)
    const origin = `http://127.0.0.1:${server.port}`
    await page.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => {})
    await page.navigate(`${origin}/index.html`)
    await page.until('the grid', 60_000, () => page.eval('!!window.__sheet?.store.get().active'))
    await sleep(800)
    const sheet = 'window.__sheet.api.getActiveWorkbook().getActiveSheet()'
    // A cell's middle on screen: the grid's canvas, at the cell's place there (headers counted, nothing scrolled).
    const at = (ref: string) => page.eval<{ x: number; y: number }>(`(() => {
      const canvas = document.querySelector('canvas[id^="univer-sheet-main-canvas"]').getBoundingClientRect();
      const cell = ${sheet}.getRange(${JSON.stringify(ref)}).getCellRect();
      return { x: canvas.left + cell.x + cell.width / 2, y: canvas.top + cell.y + cell.height / 2 };
    })()`)
    // What the cell shows: a typed cell may be kept as a document of its own with no value of its own.
    const shown = (ref: string) => page.eval<string>(`${sheet}.getRange(${JSON.stringify(ref)}).getDisplayValue()`)
    const click = async (ref: string, count = 1) => {
      await page.click(await at(ref), count)
      await sleep(200)
    }
    const check = async ({ name, ref, want, within }: Case) => {
      await sleep(400)
      const got = await shown(ref)
      if (within === undefined ? got === want : typedIn(got, within, want)) passed.push(`${name}: ${ref} = ${JSON.stringify(got)}`)
      else misses.push(`${name}: ${ref} shows ${JSON.stringify(got)}, not ${within === undefined ? JSON.stringify(want) : `${JSON.stringify(within)} with ${JSON.stringify(want)} typed in it`}`)
    }

    await click('G3')
    await page.typeKeys('Y')
    await page.key('Enter')
    await check({ name: 'a letter into an empty cell, then Return', ref: 'G3', want: 'Y' })
    await page.typeKeys('Y')
    await page.key('Enter')
    await check({ name: 'the next one down after Return', ref: 'G4', want: 'Y' })

    await click('B5')
    await page.typeKeys('Over')
    await page.key('Enter')
    await check({ name: 'over a filled cell', ref: 'B5', want: 'Over' })

    await click('C6')
    await page.typeKeys('250')
    await page.key('Enter')
    await check({ name: 'a number', ref: 'C6', want: '250' })

    await click('H2')
    await page.typeKeys('=C3*2')
    await page.key('Enter')
    await check({ name: 'a formula', ref: 'H2', want: String(((2 * 13) % 97) * 2) })

    await click('A7')
    await page.key('F2')
    await page.typeKeys('X')
    await page.key('Enter')
    await check({ name: 'F2, then typed at the end', ref: 'A7', want: 'Person 6X' })

    // The caret lands where the press did, so the letter may go inside the text (a Mac's font metrics) or past it.
    await click('A8', 2)
    await page.typeKeys('Z')
    await page.key('Enter')
    await check({ name: 'a double-click, then typed', ref: 'A8', want: 'Z', within: 'Person 7' })

    await click('G9')
    await page.typeKeys('away')
    await click('G12')
    await check({ name: 'typed, then a click on another cell', ref: 'G9', want: 'away' })

    await click('G10')
    await page.typeKeys('tab')
    await page.key('Tab')
    await check({ name: 'typed, then Tab', ref: 'G10', want: 'tab' })

    await click('G11')
    await page.eval('navigator.clipboard.writeText("pasted")')
    // The platform's own chord: ⌘V on a Mac, Ctrl+V elsewhere (CDP's modifier bits: 4 Meta, 2 Ctrl).
    const paste = { key: 'v', code: 'KeyV', modifiers: process.platform === 'darwin' ? 4 : 2, windowsVirtualKeyCode: 86, commands: ['paste'] }
    await page.send('Input.dispatchKeyEvent', { ...paste, type: 'keyDown' })
    await page.send('Input.dispatchKeyEvent', { ...paste, type: 'keyUp' })
    await check({ name: 'a paste', ref: 'G11', want: 'pasted' })
    if (misses.length) await page.shot(join(out, 'miss.png'))
  } finally {
    abort.abort()
    proc.kill('SIGKILL')
    void server.stop(true)
    rmSync(profile, { recursive: true, force: true })
    if (!values.keep) rmSync(out, { recursive: true, force: true })
  }
  for (const line of passed) console.log(`ok   ${line}`)
  for (const line of misses) console.error(`MISS ${line}`)
  return misses.length ? 1 : 0
}

if (import.meta.main) process.exit(await main())
