/**
 * Looks only. From the repo root:
 *   bun src/renderer/src/oneDocket/features/asks/build.ts [list board timeline] [--shots]
 * Renders each look with scripts/ui-preview.ts, writes one live page a look under .looks/asks/serve
 * (fonts beside it, so it draws over http), and with --shots takes every scene's picture at 1440 and 390,
 * dark and light, from the server on PORT (python3 -m http.server 4571 --directory .looks/asks/serve).
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../../../../..')
const out = join(root, '.looks/asks')
const PORT = 4571
const LOOKS = { list: 'AsksList', board: 'AsksBoard', timeline: 'AsksTimeline' } as const
const SCENES = ['list', 'all', 'open', 'said', 'fix', 'wrong', 'burst-said', 'burst', 'empty']
const SIZES = [[1440, 900], [390, 844]] as const

const args = process.argv.slice(2)
const shots = args.includes('--shots')
const picked = (Object.keys(LOOKS) as (keyof typeof LOOKS)[]).filter(look => !args.some(arg => arg in LOOKS) || args.includes(look))

function chrome(): string {
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const build = readdirSync(cache).filter(dir => dir.startsWith('chromium_headless_shell-')).sort().reverse()[0]
  return join(cache, build, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')
}

mkdirSync(join(out, 'serve'), { recursive: true })
mkdirSync(join(out, 'shots'), { recursive: true })
if (!existsSync(join(out, 'serve/fonts'))) cpSync(join(root, 'src/renderer/src/assets/fonts'), join(out, 'serve/fonts'), { recursive: true })

for (const look of picked) {
  const made = spawnSync('bun', ['scripts/ui-preview.ts', `src/renderer/src/oneDocket/features/asks/Asks.preview.tsx#${LOOKS[look]}`, '--fresh', '--width', '1440', '--out', join(out, 'raw')], { cwd: root, encoding: 'utf8' })
  if (made.status !== 0) throw new Error(made.stdout + made.stderr)
  const html = readFileSync(join(out, 'raw', LOOKS[look] + '.html'), 'utf8')
    .replace(/<base [^>]*>/, '')
    .replace(/url\("file:[^"]*?\/assets\/fonts\//g, 'url("fonts/')
    .replace(/<title>[^<]*<\/title>/, `<title>Asks, ${look}</title>`)
  writeFileSync(join(out, 'serve', look + '.html'), html)
  console.log(`http://127.0.0.1:${PORT}/${look}.html`)
  if (!shots) continue
  const jobs = SCENES.flatMap(scene => (['dark', 'light'] as const).flatMap(theme => SIZES.map(([width, height]) => ({ scene, theme, width, height }))))
  const binary = chrome()
  for (let at = 0; at < jobs.length; at += 6) {
    await Promise.all(jobs.slice(at, at + 6).map(async ({ scene, theme, width, height }) => {
      const png = join(out, 'shots', `${look}-${scene}-${theme}-${width}.png`)
      const run = Bun.spawn([binary, '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--virtual-time-budget=2500', `--screenshot=${png}`,
        `--window-size=${width},${height}`, `http://127.0.0.1:${PORT}/${look}.html?theme=${theme}&bare#${scene}`], { stdout: 'ignore', stderr: 'ignore' })
      await run.exited
    }))
  }
  console.log(`${jobs.length} pictures of ${look}`)
}
