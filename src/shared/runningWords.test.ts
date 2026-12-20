import { describe, expect, it } from 'vitest'
import type { RunningThing } from './running'
import { agentWords, detailWords, endedLine, endedWords, groupWords, headWords, shownFolder, upWords, windowName } from './runningWords'

const NOW = 1_800_000_000_000
const thing = (over: Partial<RunningThing>): Pick<RunningThing, 'kind' | 'name' | 'detail' | 'since' | 'state' | 'ended'> => ({
  kind: 'command',
  name: 'Typecheck',
  detail: {},
  since: NOW - 3 * 60_000,
  state: 'running',
  ...over
})

describe('a group of processes in words, from what the box ran', () => {
  it('names a typecheck under a shell and a carrier, and says what was started', () => {
    // Heaviest first, then top down: the model's shell, the `heavy` wrapper, bun, tsc.
    const shell = "/bin/bash -c source /x/snapshot-bash-abc.sh && eval 'bash .temp-code/bin/heavy --tc bun run typecheck'"
    const heavy = 'bash /x/.temp-code/bin/heavy --tc bun run typecheck'
    const bun = '/srv/agents/home/.bun/bin/bun run typecheck'
    const tsc = 'node /x/node_modules/.bin/tsc --noEmit -p tsconfig.node.json'
    expect(groupWords([tsc, bun, heavy, shell], [shell, heavy, bun, tsc])).toEqual({ name: 'Typecheck', head: 'bun run typecheck' })
  })

  it('names a build run through timeout', () => {
    const top = 'timeout --kill-after=30 60m node_modules/.bin/electron-vite build'
    const node = '/usr/bin/node --max-old-space-size=8192 /x/node_modules/.bin/electron-vite build'
    expect(groupWords([node, top], [top, node])).toEqual({ name: 'Build', head: 'electron-vite build' })
  })

  it('takes the head from the process that named it, never a pipe beside it', () => {
    const shell = "/bin/bash -c 'bunx vitest run src/x.test.ts 2>&1 | ugrep src'"
    expect(groupWords(['node /x/vitest.mjs run src/x.test.ts', 'ugrep src', shell], [shell, 'ugrep src', 'bunx vitest run src/x.test.ts', 'node /x/vitest.mjs run src/x.test.ts'])).toEqual({
      name: 'Tests',
      head: 'bunx vitest run'
    })
  })

  it('names a loop that waits and a search the model ran, from what the box ran', () => {
    const loop = `/bin/bash -c 'until grep -q "^done all" /tmp/steps 2>/dev/null; do sleep 15; done'`
    // With no script, a wait says what it waits with, so a sleep and a followed log do not read alike.
    expect(groupWords(['sleep 15', loop], [loop, 'sleep 15'])).toEqual({ name: 'Wait', head: 'sleep' })
    expect(groupWords(['tail /tmp/gate.log', loop], [loop, 'tail /tmp/gate.log'])).toEqual({ name: 'Wait', head: 'tail gate.log' })
    // A wait a script makes says the script: what waits, and for what.
    const slot = '/bin/bash /tmp/r7-heavy.sh bun run typecheck:web'
    expect(groupWords(['sleep 3', slot, loop], [loop, slot, 'sleep 3'])).toEqual({ name: 'Wait', head: 'r7-heavy.sh bun run' })
    const search = "/bin/bash -c 'ugrep -rn foo src'"
    expect(groupWords(['ugrep -rn foo src', search], [search, 'ugrep -rn foo src'])).toEqual({ name: 'Search', head: '' })
  })

  it('puts the word that says what runs first: a runner gives way to the file it runs, never to a subcommand', () => {
    expect(headWords('node /x/node_modules/.bin/electron-vite build --watch')).toBe('electron-vite build')
    expect(headWords('python3 /srv/app/manage.py runserver 8000')).toBe('manage.py runserver')
    expect(headWords('bun run typecheck:node')).toBe('bun run typecheck:node')
    expect(headWords('bunx vitest run src/x.test.ts')).toBe('bunx vitest run')
    expect(headWords('TOKEN=abc node /x/serve.js --token s3cr3tvalue1234567890abcd')).toBe('serve.js')
    expect(headWords("/bin/bash -c 'echo hi'")).toBe('bash')
  })

  it('a thing with nothing of its own to say borrows the model\'s words for its call, never a guessed tie\'s', () => {
    expect(detailWords(thing({ name: 'Wait', detail: {}, said: 'Wait for the gate to finish' }), NOW)).toBe('Wait for the gate to finish, 3m')
    expect(detailWords(thing({ name: 'Wait', detail: {}, said: 'Wait for the gate to finish', callSure: false }), NOW)).toBe('3m')
    expect(detailWords(thing({ name: 'Build', detail: { head: 'bun run build' }, said: 'Build the bundle' }), NOW)).toBe('bun run build, 3m')
  })

  it('leaves an unknown command unnamed, with its head', () => {
    expect(groupWords(['bun scripts/sister-looks.ts --port 34051'], ['bun scripts/sister-looks.ts --port 34051'])).toEqual({ name: null, head: 'sister-looks.ts' })
  })

  it('tells a proof window, a preview, a dev copy and an app window apart', () => {
    const xvfb = '/bin/sh /usr/bin/xvfb-run -a -s -screen 0 1600x1100x24 -nolisten tcp /x/node_modules/electron/dist/electron --no-sandbox'
    expect(windowName([xvfb, 'node /x/scripts/one-docket-proof/sweep.mjs keep window-19643'])).toBe('Proof window')
    expect(windowName(['node /x/node_modules/.bin/electron-vite preview', '/x/electron/dist/electron .'])).toBe('Preview window')
    expect(windowName(['bun run dev', '/x/electron/dist/electron .'])).toBe('Dev instance')
    expect(windowName([xvfb, '/x/electron/dist/electron .'])).toBe('App window')
    expect(windowName(['Xvfb :99 -screen 0 1600x1100x24'])).toBe('Virtual display')
  })

  it('names agent apps', () => {
    expect(agentWords('/srv/x/claude-agent-sdk-linux-x64/claude --output-format stream-json')).toBe('Claude Code')
    expect(agentWords('/x/bin/codex -c skills.config=[] app-server')).toBe('Codex')
    expect(agentWords('/x/bin/something')).toBe('Agent app')
  })
})

describe("a row's lines", () => {
  it('says the age in one unit', () => {
    expect(upWords(NOW - 20_000, NOW)).toBe('<1m')
    expect(upWords(NOW - 42 * 60_000, NOW)).toBe('42m')
    expect(upWords(NOW - 3 * 3_600_000, NOW)).toBe('3h')
    expect(upWords(NOW - 50 * 3_600_000, NOW)).toBe('2d')
  })

  it('makes the detail line from the parts, never repeating the name', () => {
    expect(detailWords(thing({ kind: 'server', name: 'Vite dev server', detail: { port: 5173, head: 'bun run dev' }, since: NOW - 42 * 60_000 }), NOW)).toBe('localhost:5173, 42m')
    expect(detailWords(thing({ name: 'Build', detail: { head: 'bun run build' } }), NOW)).toBe('bun run build, 3m')
    expect(detailWords(thing({ name: 'bun run build', detail: { head: 'bun run build' } }), NOW)).toBe('3m')
    expect(detailWords(thing({ kind: 'agent', name: 'Agent app', detail: { what: 'Claude Code', helpers: 3 } }), NOW)).toBe('Claude Code, 3 MCP servers')
    expect(detailWords(thing({ kind: 'browser', name: 'Browser', detail: { pages: 2 }, since: NOW - 12 * 60_000 }), NOW)).toBe('2 pages, 12m')
  })

  it('says why a thing ended, naming who holds a taken port', () => {
    const heldBy = { name: 'Vite dev server', threadId: 't2', threadTitle: 'Lodge booking' }
    expect(endedWords(thing({ state: 'ended', ended: { at: NOW, how: 'failed', bad: true, reason: { kind: 'port-taken', port: 5173, heldBy } } }), NOW)).toBe(
      'Port 5173 is taken by Vite dev server in Lodge booking'
    )
    expect(endedWords(thing({ state: 'ended', ended: { at: NOW, how: 'swept', bad: true, reason: { kind: 'lost-parent' } } }), NOW)).toBe('Swept: lost its parent')
    expect(endedWords(thing({ state: 'ended', ended: { at: NOW - 2 * 60_000, how: 'failed', bad: true } }), NOW)).toBe('Failed 2m ago')
    expect(endedWords(thing({}), NOW)).toBe('')
  })

  it("says an ended row's one line: when, then why", () => {
    const heldBy = { name: 'Vite dev server', threadId: 't2', threadTitle: 'Lodge booking' }
    const port = { kind: 'port-taken' as const, port: 5173, heldBy }
    expect(endedLine(thing({ state: 'ended', ended: { at: NOW - 2 * 60_000, how: 'failed', bad: true, reason: port } }), NOW)).toBe(
      'Ended 2m ago: port 5173 is taken by Vite dev server in Lodge booking'
    )
    expect(endedLine(thing({ state: 'ended', ended: { at: NOW, how: 'swept', bad: true, reason: { kind: 'lost-parent' } } }), NOW)).toBe('Swept just now: it lost its parent')
    expect(endedLine(thing({ state: 'ended', ended: { at: NOW - 2 * 60_000, how: 'failed', bad: true, reason: { kind: 'out-of-memory' } } }), NOW)).toBe('Ended 2m ago: ran out of memory')
    expect(endedLine(thing({ state: 'ended', ended: { at: NOW - 2 * 60_000, how: 'failed', bad: true } }), NOW)).toBe('Failed 2m ago')
    expect(endedLine(thing({}), NOW)).toBe('')
  })

  it('shows a folder from the project or home, never whole', () => {
    expect(shownFolder('/srv/w/shop/app', { project: '/srv/w/shop', home: '/srv/agents/home' })).toBe('app')
    expect(shownFolder('/srv/w/shop', { project: '/srv/w/shop' })).toBe('.')
    expect(shownFolder('/srv/agents/home/tmp/x', { home: '/srv/agents/home' })).toBe('~/tmp/x')
    expect(shownFolder('/var/lib/thing', {})).toBe('thing')
  })
})
