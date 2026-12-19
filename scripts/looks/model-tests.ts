/**
 * Draws the model-test looks (src/renderer/src/oneDocket/features/modelTests):
 *   bun scripts/looks/model-tests.ts [--only a | a/judge] [--out .looks/model-tests] [--no-shots]
 *
 * Each scene goes through scripts/ui-preview.ts, then loses the preview's own
 * frame (its theme links, its label, its page inset) so the page is the pane
 * alone, in dark and light. With a headless Chrome it also writes a picture
 * of each at 1440×860 and 390×844, and one index page that walks them.
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const root = resolve(import.meta.dirname, '../..')
const dir = 'src/renderer/src/oneDocket/features/modelTests'

export const LOOKS = {
  a: {
    title: 'The judging table', file: 'lookTable.preview.tsx', name: 'LookTable',
    scenes: [['judge', 'Twelve to judge'], ['result', 'One result'], ['revealed', 'Revealed'], ['running', 'A run'], ['runbook', 'Runbook'], ['new', 'New test'], ['fromThread', 'From a thread'], ['card', 'What a thread reads'], ['empty', 'Empty']]
  },
  b: {
    title: 'One at a time', file: 'lookFocus.preview.tsx', name: 'LookFocus',
    scenes: [['home', 'Twelve to judge'], ['judge', 'Judging'], ['diff', 'Judging a build'], ['tie', 'A tie, revealed'], ['running', 'A run'], ['runbook', 'Runbook'], ['new', 'New test'], ['fromThread', 'From a thread'], ['card', 'What a thread reads'], ['empty', 'Empty']]
  },
  c: {
    title: 'The board by kind', file: 'lookBoard.preview.tsx', name: 'LookBoard',
    scenes: [['board', 'Twelve to judge'], ['judge', 'Judging'], ['revealed', 'Revealed'], ['running', 'A run'], ['kind', 'A kind in the runbook'], ['runbook', 'Runbook'], ['new', 'New test'], ['fromThread', 'From a thread'], ['card', 'What a thread reads'], ['empty', 'Empty']]
  }
} as const

const SIZES = [[1440, 860], [390, 844]] as const
const THEMES = ['dark', 'light'] as const

function chrome(): string | null {
  if (process.env.TEMP_CODE_CHROME) return process.env.TEMP_CODE_CHROME
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue
    for (const build of readdirSync(cache).filter((name) => name.startsWith('chromium_headless_shell-')).sort().reverse()) {
      for (const inner of readdirSync(join(cache, build))) {
        const binary = join(cache, build, inner, 'chrome-headless-shell')
        if (existsSync(binary)) return binary
      }
    }
  }
  return null
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: root, env })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.on('close', (code) => (code === 0 ? done(output) : fail(new Error(`${command} ${args.join(' ')}\n${output}`))))
  })
}

const BARE = '<style>body{margin:0!important;padding:0!important}main{width:auto!important}.preview-themes,.preview-label{display:none!important}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;transition:none!important}</style>'

async function scene(look: keyof typeof LOOKS, name: string, out: string, shell: string | null): Promise<void> {
  const { file, name: component } = LOOKS[look]
  const scratch = join(tmpdir(), `looks-mt-${look}-${name}`)
  await rm(scratch, { recursive: true, force: true })
  await run(process.execPath, ['scripts/ui-preview.ts', `${dir}/${file}#${component}`, '--props', JSON.stringify({ scene: name }), '--out', scratch, '--fresh'])
  await mkdir(join(out, look), { recursive: true })
  for (const theme of THEMES) {
    const html = await readFile(join(scratch, `${component}${theme === 'light' ? '.light' : ''}.html`), 'utf8')
    const page = join(out, look, `${name}.${theme}.html`)
    await writeFile(page, html.replace('</head>', `${BARE}</head>`))
    if (!shell) continue
    for (const [width, height] of SIZES) {
      await run(shell, ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', '--virtual-time-budget=1500', `--window-size=${width},${height}`, `--screenshot=${join(out, look, `${name}.${theme}.${width}.png`)}`, pathToFileURL(page).href])
    }
  }
  await rm(scratch, { recursive: true, force: true })
  console.log(`${look}/${name}`)
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { only: { type: 'string' }, out: { type: 'string', default: join(root, '.looks/model-tests') }, 'no-shots': { type: 'boolean', default: false } } })
  const out = resolve(values.out)
  const shell = values['no-shots'] ? null : chrome()
  const [onlyLook, onlyScene] = values.only?.split('/') ?? []
  const jobs: (() => Promise<void>)[] = []
  for (const look of Object.keys(LOOKS) as (keyof typeof LOOKS)[]) {
    if (onlyLook && onlyLook !== look) continue
    if (!existsSync(join(root, dir, LOOKS[look].file))) continue
    for (const [name] of LOOKS[look].scenes) if (!onlyScene || onlyScene === name) jobs.push(() => scene(look, name, out, shell))
  }
  // Six at a time: each is a bun, a stylesheet compile and four pictures.
  const failed: string[] = []
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job().catch((error) => failed.push(String(error.message).slice(0, 1500)))
  }))
  for (const line of failed) console.error(line)
  if (failed.length) process.exit(1)
  for (const look of Object.keys(LOOKS) as (keyof typeof LOOKS)[]) {
    if (!existsSync(join(out, look))) continue
    await writeFile(join(out, look, 'index.html'), viewer(look))
    if (shell) await sheet(look, out, shell)
  }
}

/** The page a look is opened at: one frame, and the scene, the size and the theme to show in it. */
function viewer(look: keyof typeof LOOKS): string {
  const { title, scenes } = LOOKS[look]
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
  html{color-scheme:light dark;font:13px/20px -apple-system,system-ui,sans-serif}
  body{margin:0;background:Canvas;color:CanvasText}
  nav{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;padding:8px 12px;border-bottom:1px solid color-mix(in srgb,CanvasText 14%,transparent)}
  nav div{display:flex;flex-wrap:wrap;gap:2px}
  button{font:inherit;color:inherit;background:none;border:0;border-radius:6px;padding:4px 8px}
  button:hover{background:color-mix(in srgb,CanvasText 7%,transparent)}
  button[aria-pressed=true]{background:color-mix(in srgb,CanvasText 12%,transparent);font-weight:600}
  button:focus-visible{outline:2px solid Highlight;outline-offset:-2px}
  main{padding:12px;overflow:hidden}
  #fit{transform-origin:0 0}
  iframe{display:block;border:0;outline:1px solid color-mix(in srgb,CanvasText 14%,transparent)}
</style></head><body>
<nav><div id="scenes"></div><div id="sizes"></div><div id="themes"></div></nav>
<main><div id="fit"><iframe id="frame" title="${title}"></iframe></div></main>
<script>
  const scenes = ${JSON.stringify(scenes)}, sizes = [['1440', 860], ['390', 844]], themes = ['dark', 'light']
  const at = Object.assign({ scene: scenes[0][0], size: '1440', theme: 'dark' }, Object.fromEntries(new URLSearchParams(location.hash.slice(1))))
  const frame = document.getElementById('frame'), fit = document.getElementById('fit')
  function row(id, key, items) {
    const box = document.getElementById(id)
    box.replaceChildren(...items.map(([value, word]) => {
      const button = document.createElement('button')
      button.textContent = word
      button.setAttribute('aria-pressed', String(at[key] === value))
      button.onclick = () => { at[key] = value; draw() }
      return button
    }))
  }
  function draw() {
    row('scenes', 'scene', scenes)
    row('sizes', 'size', sizes.map(([width]) => [width, width + ' wide']))
    row('themes', 'theme', themes.map((theme) => [theme, theme[0].toUpperCase() + theme.slice(1)]))
    const [width, height] = sizes.find(([value]) => value === at.size)
    frame.width = width; frame.height = height
    const src = at.scene + '.' + at.theme + '.html'
    if (!frame.src.endsWith('/' + src)) frame.src = src
    const scale = Math.min(1, (document.documentElement.clientWidth - 24) / width)
    fit.style.transform = 'scale(' + scale + ')'
    fit.style.height = height * scale + 'px'
    history.replaceState(null, '', '#' + new URLSearchParams(at))
  }
  addEventListener('resize', draw)
  draw()
</script></body></html>`
}

/** One picture of a look: its judging screen whole, then every scene at 1440 in both themes, then the phone's. */
async function sheet(look: keyof typeof LOOKS, out: string, shell: string): Promise<void> {
  const { scenes } = LOOKS[look]
  const hero = look === 'a' ? 'judge' : look === 'b' ? 'judge' : 'judge'
  const shot = (name: string, theme: string, width: number) => pathToFileURL(join(out, look, `${name}.${theme}.${width}.png`)).href
  const rest = scenes.filter(([name]) => name !== hero)
  const cell = (name: string, word: string, theme: string, width: number, css: number) => `<figure><img src="${shot(name, theme, width)}" width="${css}"><figcaption>${word}</figcaption></figure>`
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:24px;width:1392px;background:#8b8d92;font:12px/16px -apple-system,system-ui,sans-serif;color:#111}
    figure{margin:0} img{display:block} figcaption{padding:4px 0 0}
    .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:16px 16px;margin-top:16px}
    .phones{display:grid;grid-template-columns:repeat(6,1fr);gap:16px 14px;margin-top:16px}
  </style>
  ${cell(hero, scenes.find(([name]) => name === hero)![1], 'dark', 1440, 1392)}
  <div class="grid">${cell(hero, 'Light', 'light', 1440, 688)}${rest.map(([name, word], index) => cell(name, word, index % 2 ? 'dark' : 'light', 1440, 688)).join('')}</div>
  <div class="phones">${scenes.slice(0, 6).map(([name, word], index) => cell(name, word, index % 2 ? 'light' : 'dark', 390, 220)).join('')}</div>`
  const page = join(out, look, 'sheet.html')
  await writeFile(page, html)
  const rows = Math.ceil((rest.length + 1) / 2)
  const height = 24 + 831 + 20 + 16 + rows * (411 + 20 + 16) + 16 + 476 + 20 + 24
  await run(shell, ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=1.5', `--window-size=1440,${height}`, `--screenshot=${join(out, look, 'sheet.png')}`, pathToFileURL(page).href])
  await rm(page)
}

await main()
