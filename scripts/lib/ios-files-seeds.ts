/**
 * The files-anywhere set's seeds (TC_TEST_FILES_SEEDS=1 on scripts/ios-client-test-server.ts): a folder with one file
 * of every kind the phone opens, and a reply that names each. The fake relayed hosts are this server under other ids,
 * so the same thread stands on the paired computer and on one behind it. Fixture names and drawn pictures alone.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '../../src/shared/events'
import { answer, read } from './ios-seeds'
import { pdfOf } from './ios-work-seeds'

type Rgb = [number, number, number]
type Draw = (w: number, h: number, pixel: (x: number, y: number) => Rgb) => Buffer

export const FILES_THREAD = 'ios-files-anywhere'
export const FILES_THREAD_TITLE = 'Trail guide files'
export const FILES_FOLDER = 'trail-guide'

/** What the reply calls each file, and its name in the folder: a row of the walk each. */
export const FILES_LINKS: readonly { words: string; path: string }[] = [
  { words: 'Trail map', path: 'map.png' },
  { words: 'Tall poster', path: 'poster.jpg' },
  { words: 'Loop sketch', path: 'sketch.gif' },
  { words: 'Badge', path: 'badge.svg' },
  { words: 'Field handbook', path: 'handbook.pdf' },
  { words: 'Warm-up clip', path: 'warm-up.mp4' },
  { words: 'Bell', path: 'bell.m4a' },
  { words: 'Letter', path: 'letter.docx' },
  { words: 'Budget', path: 'budget.xlsx' },
  { words: 'Briefing', path: 'briefing.pptx' },
  { words: 'Live page', path: 'site/index.html' },
  { words: 'Read me', path: 'README.md' },
  { words: 'Loader at its line', path: 'loader.ts:42' },
  { words: 'Long log', path: 'long.log' },
  { words: 'Stops', path: 'stops.csv' },
  { words: 'Whole folder', path: '' },
  { words: 'Gone', path: 'gone.txt' }
]

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Trail guide</title><link rel="stylesheet" href="look.css"></head>
<body><h1>Trail guide</h1><img src="../badge.svg" alt="Badge" width="96" height="96"><p id="count">Loading</p><p><a href="second.html">The second page</a></p><p><a href="https://example.com/">Example</a></p><script src="count.js"></script></body></html>`

const loader = Array.from({ length: 120 }, (_, i) =>
  i === 41 ? "  if (stops.length === 0) throw new Error('The trail has no stops')" : `  stops.push({ id: ${i}, name: 'Stop ${i}', length: ${(i * 37) % 900} })`
).join('\n')

const README = `# Trail guide

The guide has twelve stops. Start at the [map](map.png), then read the [handbook](handbook.pdf).

| Stop | Length |
| --- | --- |
| Oak gate | 400 m |
| Mill bridge | 900 m |

- [x] Print the map
- [ ] Check the bridge

\`\`\`ts
await loadTrail('north loop')
\`\`\`
`

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240"><circle cx="120" cy="120" r="108" fill="#2f7d5b"/><path d="M60 160 L110 80 L140 125 L160 100 L190 160 Z" fill="#fff"/></svg>'

const mac = (command: string, args: string[]): boolean => spawnSync(command, args, { encoding: 'utf8' }).status === 0

/** Writes the folder; the kinds only a Mac's tools make are left out elsewhere, and their links then say so. */
export function writeTrailFiles(dir: string, repo: string, png: Draw): void {
  // Hills under a sky, so a crop, a stretch or a turned picture shows.
  const hills = (w: number, h: number, [r, g, b]: Rgb): Buffer =>
    png(w, h, (x, y) => (y > h * (0.62 + 0.12 * Math.sin((x / w) * 9)) ? [r * 0.55, g * 0.55, b * 0.55] : y > h * (0.45 + 0.14 * Math.sin((x / w) * 5 + 1)) ? [r, g, b] : [205 - (y / h) * 40, 222 - (y / h) * 30, 236]).map(Math.round) as Rgb)
  mkdirSync(join(dir, 'site'), { recursive: true })
  mkdirSync(join(dir, 'photos'), { recursive: true })
  const put = (name: string, bytes: string | Buffer): void => writeFileSync(join(dir, name), bytes)
  put('map.png', hills(1600, 1000, [47, 125, 91]))
  put('photos/bridge.png', hills(900, 1400, [70, 110, 190]))
  put('photos/gate.png', hills(1400, 900, [190, 120, 60]))
  put('badge.svg', SVG)
  put('handbook.pdf', pdfOf(['Field handbook', 'Before you go', 'The north loop', 'Coming back'].map((title, i) => [title, `Page ${i + 1} of 4.`, 'Dummy text for the proof.'])))
  put('site/index.html', PAGE)
  put('site/second.html', '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="look.css"><h1>Second page</h1><p><a href="./">Back</a></p>')
  put('site/look.css', 'body{font:17px/1.5 system-ui;margin:24px;background:#f6f3ea;color:#21302a}a{color:#2f7d5b}')
  put('site/count.js', "document.getElementById('count').textContent = 'Twelve stops'")
  put('README.md', README)
  put('loader.ts', loader)
  put('long.log', Array.from({ length: 6_000 }, (_, i) => `${String(i + 1).padStart(5, '0')} stop ${i % 12} read in ${(i * 7) % 90} ms`).join('\n'))
  put('stops.csv', 'stop,length\nOak gate,400\nMill bridge,900\n')
  for (const [from, to] of [['hypixel/Script.docx', 'letter.docx'], ['hypixel/Shot list.xlsx', 'budget.xlsx'], ['hypixel/Review deck.pptx', 'briefing.pptx']] as const) {
    copyFileSync(join(repo, 'resources/work-templates', from), join(dir, to))
  }
  put('poster-tall.png', hills(900, 2600, [150, 80, 150]))
  mac('sips', ['-s', 'format', 'jpeg', join(dir, 'poster-tall.png'), '--out', join(dir, 'poster.jpg')])
  mac('sips', ['-s', 'format', 'gif', join(dir, 'photos/gate.png'), '--out', join(dir, 'sketch.gif')])
  mac('afconvert', ['-f', 'm4af', '-d', 'aac', '/System/Library/Sounds/Glass.aiff', join(dir, 'bell.m4a')])
  // A clip needs an encoder this script has not: the run records the simulator's own screen and names the file.
  const clip = process.env.TC_TEST_CLIP
  if (clip && existsSync(clip)) copyFileSync(clip, join(dir, 'warm-up.mp4'))
}

/** The thread: pictures, a clip and a PDF he sent, a page and its reply, and a link of every kind. */
export function trailRows(dir: string, page: { pageId: string; title: string }): AgentEvent[] {
  const attachments = [
    { name: 'map.png', mime: 'image/png', kind: 'image' as const, path: join(dir, 'map.png') },
    { name: 'warm-up.mp4', mime: 'video/mp4', kind: 'file' as const, path: join(dir, 'warm-up.mp4') },
    { name: 'handbook.pdf', mime: 'application/pdf', kind: 'file' as const, path: join(dir, 'handbook.pdf') },
    { name: 'budget.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'file' as const, path: join(dir, 'budget.xlsx') }
  ]
  const links = FILES_LINKS.map(({ words, path }) => `- [${words}](${join(dir, path)})`)
  return [
    { type: 'user-text', text: 'Here is what I have for the trail guide. Put it together.', attachments },
    ...read('tg1', join(dir, 'loader.ts')),
    { type: 'tool-call', callId: 'tg2', name: 'mcp__app__html_render', input: { title: page.title, height: 240 } },
    { type: 'tool-result', callId: 'tg2', output: JSON.stringify({ htmlRender: { sessionId: FILES_THREAD, pageId: page.pageId, title: page.title, height: 240, heights: [[320, 240], [400, 220], [864, 200]] }, message: 'Shown to the reader above your reply.' }), isError: false },
    answer('tg3', `The guide is together. Every part of it:\n\n${links.join('\n')}\n- [The gateway thread](#thread:ios-chat)\n- [Example](https://example.com/)`),
    answer('tg4', 'The loader is `trail-guide/loader.ts:42`; `console.log` and `origin/master` are only words.'),
    { type: 'turn-complete' }
  ]
}
