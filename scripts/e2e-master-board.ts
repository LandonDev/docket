/**
 * The master board, live (docs/LAYOUT.md "Master"): a built desktop window
 * on its own data, linked to an isolated box, over a real small batch. The
 * threads are real harnesses with their real tools on a scratch project;
 * only the model is scripted (journeys/lib/fakeProvider.ts), so each thread
 * does exactly what its message names. Proves, in one window that is never
 * reloaded:
 *   1. the master writes its status (update_notes): the board's head shows
 *      the sentence and its age; it writes a second: the head changes and
 *      the first is a line of the timeline;
 *   2. a batch thread lands its branch (merge_branch on the scratch
 *      project): its row moves to Landed with the time it landed, and the
 *      timeline says "Landed" with its title;
 *   3. the last thread settles, the batch's steps run and the gate fails
 *      (the scratch project's own gate script): the step is a row under
 *      Needs you with the failure in words and Run again, and the timeline
 *      says "Tests failed" (the step stored as "Gate" is said as "Tests");
 *   4. Run again sends the master his message, and the master runs the gate
 *      again with its own `batch_gate`; with the gate mended it passes, the
 *      row leaves and the timeline says "Tests passed".
 * Pictures of each stage land in --out (default /tmp/tc-master-board).
 * Run: electron-vite build, then bun scripts/e2e-master-board.ts [--out <dir>]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fakeMessage, startFakeProvider, type FakeRequest, type FakeTool } from './journeys/lib/fakeProvider'
import { instancePids, Pair, words } from './journeys/lib/shape'

const repo = resolve(import.meta.dir, '..')
const outFlag = process.argv.indexOf('--out')
const out = resolve(outFlag > 0 ? process.argv[outFlag + 1] : '/tmp/tc-master-board')
mkdirSync(out, { recursive: true })
if (!existsSync(join(repo, 'out', 'renderer', 'index.html'))) throw new Error('Build the desktop app first: electron-vite build')

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}
const log = (line: string): void => console.log(`      ${line}`)
const js = JSON.stringify

// ── the scripted model ──────────────────────────────────────────────────
/** A master's message that names its next status: the model writes it with update_notes. */
const STATUS = 'BOARD-STATUS: '
/** A thread's message that makes it commit on a branch of its own and land it. */
const LAND = 'BOARD-LAND'
const STATUS_ONE = 'Two threads are starting on the practice site and nothing needs you.'
const STATUS_TWO = 'Listener task has landed and the gate runs once the port research ends.'
const LAND_BASH = 'toolu_board_land_commit'
const LAND_MERGE = 'toolu_board_land_merge'
/** What the board's Run again sends the master for the gate (MasterView.tsx `runAgainWords`). */
const RUN_AGAIN = "Run the batch's Gate step again."
const GATE_AGAIN = 'toolu_board_gate_again'
/** The thread's own worktree and branch, one commit on it: merge_branch typechecks the branch where it is checked out. */
const COMMIT =
  "git worktree add -q ../practice-listener -b land-listener && printf 'export const ready = true\\n' > ../practice-listener/src/ready.ts && git -C ../practice-listener add src/ready.ts && git -C ../practice-listener -c user.name=Proof -c user.email=proof@example.test -c commit.gpgsign=false commit -qm 'Add the listener ready flag'"

function boardTool(body: FakeRequest): FakeTool | undefined {
  const said = js(body.messages ?? [])
  const texts = (body.messages ?? [])
    .filter((m) => m.role === 'user')
    .flatMap(({ content }) => (typeof content === 'string' ? [content] : content.filter((b) => b.type === 'text').map((b) => b.text ?? '')))
    .join('\n')
  const has = (name: string): string | undefined => body.tools?.find((tool) => tool.name === name || tool.name.endsWith('__' + name))?.name
  const done = (id: string): boolean => said.includes(`"tool_use_id":"${id}"`)
  // His Run again on the failed gate is a message to the master: it runs the gate with its own tool, once.
  if (texts.includes(RUN_AGAIN)) {
    const name = has('batch_gate')
    if (name && !done(GATE_AGAIN)) return { id: GATE_AGAIN, name, input: {} }
  }
  // The newest status the master was asked for, written once.
  const lines = [...texts.matchAll(/BOARD-STATUS: ([^\n"\\<]+)/g)].map((m) => m[1].trim())
  const line = lines.at(-1)
  if (line) {
    const id = 'toolu_board_status_' + String(lines.length)
    const name = has('update_notes')
    if (name && !done(id)) return { id, name, input: { section: 'State', content: line, mode: 'replace' } }
    return
  }
  if (texts.includes(LAND)) {
    const bash = has('Bash')
    const merge = has('merge_branch')
    if (bash && !done(LAND_BASH)) return { id: LAND_BASH, name: bash, input: { command: COMMIT, description: 'Commit the ready flag on a branch of its own' } }
    if (merge && done(LAND_BASH) && !done(LAND_MERGE)) return { id: LAND_MERGE, name: merge, input: { branch: 'land-listener' } }
  }
}

const startBoardProvider: typeof startFakeProvider = (onMessage, browserTurn, mailReply) =>
  startFakeProvider(onMessage, browserTurn, mailReply, (body, id) => {
    const tool = boardTool(body)
    return tool ? new Response(fakeMessage(body.model ?? 'claude-haiku-5-5', tool, id), { headers: { 'content-type': 'text/event-stream' } }) : undefined
  })

// ── the scratch project ─────────────────────────────────────────────────
/** A practice site with a typecheck that passes and a gate of its own: red until `.gate-ok` is there. */
function practiceRepo(path: string): void {
  mkdirSync(join(path, 'src'), { recursive: true })
  mkdirSync(join(path, 'scripts'), { recursive: true })
  writeFileSync(join(path, 'README.md'), '# Practice gateway\n\nA small test site.\n')
  writeFileSync(join(path, 'src', 'gateway.ts'), 'export function listen(port: number) {\n  return port\n}\n')
  writeFileSync(join(path, 'package.json'), js({ name: 'practice-gateway', private: true, scripts: { typecheck: 'echo typecheck ok' } }, null, 2) + '\n')
  writeFileSync(join(path, '.gitignore'), '.gate-ok\n')
  writeFileSync(
    join(path, 'scripts', 'gate.ts'),
    [
      "import { existsSync } from 'node:fs'",
      "const ok = existsSync('.gate-ok')",
      "console.log('gate: commit tier, 2 steps: typecheck, vitest')",
      "console.log('› typecheck')",
      "console.log('✓ typecheck 1s passed')",
      "console.log('› vitest')",
      'if (ok) {',
      "  console.log('✓ vitest 2s passed')",
      "  console.log('gate passed in 3s')",
      '} else {',
      "  console.log('✗ vitest 2s failed')",
      "  console.log(' FAIL  src/gateway.test.ts > opens the listener')",
      "  console.log('gate failed: vitest in 3s')",
      '  process.exit(1)',
      '}',
      ''
    ].join('\n')
  )
  const git = (...args: string[]): void =>
    void execFileSync('git', ['-C', path, '-c', 'user.name=Proof', '-c', 'user.email=proof@example.test', '-c', 'commit.gpgsign=false', ...args], {
      stdio: 'ignore',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'Start the practice site')
}

// ── the run ─────────────────────────────────────────────────────────────
const runs = join(repo, '.temp-code', 'journeys')
mkdirSync(runs, { recursive: true })
const root = mkdtempSync(join(runs, 'master-board-'))
const pair = new Pair(repo, root)
const stopOn = (signal: NodeJS.Signals, exitCode: number) => (): void => {
  process.exitCode = exitCode
  pair.abort.abort(new Error(signal))
}
process.on('SIGINT', stopOn('SIGINT', 130))
process.on('SIGTERM', stopOn('SIGTERM', 143))

type Thread = { id: string; title: string }

async function main(): Promise<void> {
  await pair.open(false, 'Board proof shell', { fake: true, provider: startBoardProvider, withoutTools: true, work: false })
  const { box } = pair
  const page = pair.page
  log('window and box open')

  const path = join(box.work, 'practice-gateway')
  practiceRepo(path)
  const workspace = await pair.rpc<{ id: string }>(box, 'workspace.create', { path, name: 'Practice gateway' })
  const project = await pair.rpc<{ id: string }>(box, 'project.create', { workspaceId: workspace.id, name: 'Practice gateway', mode: 'local' })
  const make = (title: string, patch: Record<string, unknown> = {}): Promise<Thread> =>
    pair.rpc<Thread>(box, 'session.create', { workspaceId: workspace.id, projectId: project.id, provider: 'claude', permission: 'auto', threadType: 'chat', title, ...patch })
  const master = await make('Practice batch', { master: true })
  await pair.rpc(box, 'batch.setRules', {
    masterId: master.id,
    rules: { land: 'as-they-finish', then: 'notify', steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'gate', name: 'Gate', kind: 'gate' }] }
  })

  const see = (label: string, test: string, ms = 60_000): Promise<void> => page.until(label, ms, () => page.eval(test))
  const text = (selector: string): Promise<string> => page.eval<string>(`[...document.querySelectorAll(${js(selector)})].map((el) => el.innerText).join('\\n')`)
  const shot = async (name: string): Promise<void> => {
    await page.shot(join(out, name + '.png'))
    log('picture ' + join(out, name + '.png'))
  }
  const send = (thread: Thread, message: string): Promise<unknown> => pair.rpc(box, 'session.send', { sessionId: thread.id, text: message })
  const state = (): Promise<{ landed: string[]; steps: { id: string; status: string; detail: string }[] }> => pair.rpc(box, 'batch.get', { masterId: master.id })
  const rowGroup = (id: string): Promise<string | null> => page.eval<string | null>(`document.querySelector('[data-board-scroller] [data-menu-id=${js(id)}]')?.getAttribute('data-group') ?? null`)

  // The window is opened once, on the master, and marked: a reload would lose the mark.
  await page.eval(`window.__docket.open(${js(master.id)})`)
  await page.eval('window.__boardProof = 1')

  // The batch: a thread that will land a branch, and one that only answers. Neither has run, so the batch waits on both.
  const listener = await make('Listener task', { masterId: master.id, startedBy: master.id, threadType: 'implementation' })
  const research = await make('Port research', { masterId: master.id, startedBy: master.id, threadType: 'research' })

  // 1. The first status: the master writes it, the head shows it.
  await see('the board', `!!document.querySelector('[data-status-head]') && !!document.querySelector('[data-board-scroller] [data-menu-id=${js(listener.id)}]')`)
  await send(master, STATUS + STATUS_ONE)
  await see('the first status in the head', `document.querySelector('[data-status-words]')?.innerText.includes(${js(STATUS_ONE)})`)
  check('the head shows the status the master wrote', (await text('[data-status-words]')).includes(STATUS_ONE))
  check('the head says its age', /^Updated (just now|\d+ min ago)$/.test((await text('[data-status-age]')).trim()), await text('[data-status-age]'))
  await shot('1-status')

  // 2. A landing: the thread commits on a branch and lands it with merge_branch.
  await send(listener, LAND + ': add the ready flag and land it.')
  const landedBy = Date.now() + 240_000
  for (;;) {
    if ((await state()).landed.includes(listener.id)) break
    if (Date.now() > landedBy) throw new Error('the listener task never landed: ' + js(await pair.rpc(box, 'session.events', { sessionId: listener.id }).catch(words)).slice(-600))
    await new Promise((r) => setTimeout(r, 1000))
  }
  check('nothing ran at the batch\'s end while a thread was still out', (await state()).steps.every((s) => s.id === 'land' || s.status === 'pending'), js((await state()).steps.map((s) => [s.id, s.status])))
  await see('the row under Landed', `document.querySelector('[data-board-scroller] [data-menu-id=${js(listener.id)}]')?.getAttribute('data-group') === 'landed'`)
  check('the landed thread sits under Landed, one line', (await rowGroup(listener.id)) === 'landed' && (await page.eval<boolean>(`document.querySelector('[data-menu-id=${js(listener.id)}]').hasAttribute('data-dense')`)))
  const clock = await text(`[data-menu-id=${js(listener.id)}] [data-clock]`)
  check('its clock says when it landed', /^\d{1,2}:\d{2}/.test(clock.trim()), clock)
  await shot('2-landed')

  // The second status: the head changes with no reload, the first becomes history.
  await send(master, STATUS + STATUS_TWO)
  await see('the second status in the head', `document.querySelector('[data-status-words]')?.innerText.includes(${js(STATUS_TWO)})`)
  check('the head follows a new status', (await text('[data-status-words]')).includes(STATUS_TWO))

  // 3. The last thread settles: the steps run and the gate fails.
  await send(research, 'Say which ports the practice site may use.')
  await see('the failed gate under Needs you', `document.querySelector('[data-board-scroller] [data-step="gate"]')?.getAttribute('data-step-status') === 'failed'`, 240_000)
  const failed = await text('[data-step="gate"]')
  check('the failed step is a row under Needs you', (await page.eval<string | null>(`document.querySelector('[data-step="gate"]').closest('[data-group]')?.getAttribute('data-group') ?? null`)) === 'needs')
  check('it says the failure in words, with Run again', failed.includes('Tests failed') && failed.includes('Run again'), failed.replace(/\s+/g, ' '))
  check('the research thread settled under Landed', (await rowGroup(research.id)) === 'landed')
  await shot('3-gate-failed')

  // The account: the master's earlier update under Updates, and with the threads' lines shown what happened, newest first, with no reload.
  await page.clickOn('[data-group-header="updates"] button', 'Show thread lines')
  await see('the thread lines', `!!document.querySelector('[data-board-scroller] [data-account="said"]')`)
  await page.eval(`document.querySelector('[data-fold="earlier"][aria-expanded="false"]')?.click()`)
  await see('the failed gate among the lines', `[...document.querySelectorAll('[data-account="said"]')].some((el) => el.innerText.includes('Tests failed'))`)
  const account = (await page.eval<string>(`[...document.querySelectorAll('[data-board-scroller] [data-account]')].map((el) => el.innerText).join('\n')`)) ?? ''
  check('the account says the landing by its title', /Listener task is done and merged/.test(account), account.replace(/\s+/g, ' ').slice(0, 300))
  check('the account says the failed step', /Tests failed/.test(account))
  // His own message quotes the second status; the updates themselves hold only the first.
  const statuses = (await page.eval<string>(`[...document.querySelectorAll('[data-account="update"]')].map((el) => el.innerText).join('\n')`)) ?? ''
  check('the account keeps the first status and does not repeat the head', statuses.includes(STATUS_ONE) && !statuses.includes(STATUS_TWO), statuses.replace(/\s+/g, ' '))
  check('the account has his messages', !!(await page.eval<boolean>(`!!document.querySelector('[data-account="you"]')`)))
  await shot('4-updates')

  // 4. Run again, with the gate mended: the master hears it, runs the gate, and the row leaves.
  writeFileSync(join(path, '.gate-ok'), '')
  await page.clickOn('[data-step="gate"] button', 'Run again')
  await see('the gate passing', `!document.querySelector('[data-board-scroller] [data-step="gate"]')`, 240_000)
  const steps = (await state()).steps
  check('Run again reached the master, which ran the gate again, and it passed', steps.find((s) => s.id === 'gate')?.status === 'passed', js(steps.map((s) => [s.id, s.status])))
  await see('the passed gate among the lines', `[...document.querySelectorAll('[data-account="said"]')].some((el) => el.innerText.includes('Tests passed'))`)
  check('the account says the gate passed', !!(await page.eval<boolean>(`[...document.querySelectorAll('[data-account="said"]')].some((el) => el.innerText.includes('Tests passed'))`)))
  await shot('5-gate-passed')

  check('the window was never reloaded', (await page.eval<number | undefined>('window.__boardProof')) === 1)
  const errors = pair.hostErrors.filter((line) => !/ResizeObserver loop/.test(line))
  check('the window logged no error', errors.length === 0, errors.slice(0, 3).join(' | '))
}

try {
  log('run ' + root)
  await main()
} catch (error) {
  check('the proof ran to its end', false, words(error))
  if (!pair.abort.signal.aborted) {
    try {
      await pair.page.shot(join(out, 'FAILED.png'))
      log('picture ' + join(out, 'FAILED.png'))
    } catch {
      /* the window did not open */
    }
  }
} finally {
  try {
    const stopped = await pair.stop()
    if (stopped.remainingPids.length || stopped.remainingPorts.length || stopped.errors.length) log('stopped ' + js(stopped))
  } catch (error) {
    log('cleanup failed ' + words(error))
  } finally {
    rmSync(root, { recursive: true, force: true })
    log('leftovers ' + js({ pids: instancePids(root), runFolder: existsSync(root) }))
  }
}
console.log(failures === 0 ? 'ALL PASS' : `${String(failures)} FAILED`)
process.exit(failures === 0 ? 0 : 1)
