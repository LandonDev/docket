/**
 * The seeds the iPad's proof set names (TC_PROOF_SET=pad, its rows `PAD_SET` in scripts/lib/ios-pad-set.sh), as
 * pure data, so scripts/ios-pad-seeds.test.ts holds each row to its thread without booting a server.
 *
 * Two kinds live here. The threads a row names that other sets shoot too (the threads, shell and features sets):
 * "Find the slow query", "Read the config loader", "Ship the iOS thread screens" and "Add dark mode to the settings
 * screen", moved here unchanged from scripts/ios-client-test-server.ts, which still seeds them for every set. A
 * change to one of these moves those sets' shots. And what only the pad set seeds (TC_TEST_PAD_SEEDS=1, set by
 * scripts/ios-sim-proof-local.ts for that set alone): a second turn of edits on "Why does the gateway refuse http for
 * Codex?", Results for the Work thread "Spring LAN check-in", and the Inbox's two states behind `POST /pad`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import type { AgentEvent } from '../../src/shared/events'
import type { GithubInboxAuth, GithubInboxRepo } from '../../src/shared/contract-github'
import { answer, edit, read, sayRows, shell, status, think, todos } from './ios-seeds'
import type { WorkSeedReady } from './ios-work-seeds'

export type AgentType = 'implementer' | 'reviewer' | 'explorer'
/** A subagent of a seeded root: its id, kind, title, model when not the base one, and its rows. */
export type SeedChild = { id: string; agentType: AgentType; title: string; model?: string; rows: AgentEvent[] }

// ── the threads other sets shoot too ────────────────────────────────────

/** The thread screen's frame: a chat root with subagents, for the toolbar's agents button; the pad's panel on Agents
 *  and its live cycles' thread (PAD_CYCLE_SESSION streams into this id). */
export const SLOW_QUERY = {
  id: 'ios-chat-agents',
  title: 'Find the slow query',
  threadType: 'chat',
  rows: [
    { type: 'user-text', text: 'Find the query that slows the dashboard down' },
    { type: 'status', status: 'running' }
  ] as AgentEvent[],
  children: [
    {
      id: 'ios-chat-agents-explorer',
      agentType: 'explorer',
      title: 'Profile the dashboard queries',
      rows: [
        { type: 'user-text', text: 'Profile the dashboard queries' },
        { type: 'status', status: 'running' },
        { type: 'tool-call', callId: 'q1', name: 'Read', input: { file_path: 'src/dashboard/queries.ts' } }
      ]
    },
    { id: 'ios-chat-agents-reviewer', agentType: 'reviewer', model: 'claude-opus-5-5', title: 'Check the index plan', rows: sayRows('ios-chat-agents-reviewer', 'Check the index plan', 'The composite index covers it.') }
  ] as SeedChild[]
} as const

/** Dynamic Type's proof (the features set's accessibility-large shot): a running chat whose transcript holds inline
 *  code in prose, a settled group of reads and a search (its table), and a live call under the working line, so the
 *  slot's timer shows above the composer too. No subagent, no edit, no notes: the pad's plain chat, no panel. */
export const CONFIG_LOADER = {
  id: 'ios-dynamic-type',
  title: 'Read the config loader',
  threadType: 'chat',
  rows: [
    { type: 'user-text', text: 'Why does the loader skip `config.local.json`?' },
    { type: 'status', status: 'running' },
    ...([['dt1', 'src/config/loader.ts'], ['dt2', 'src/config/paths.ts'], ['dt3', 'src/config/merge.ts']] as const).flatMap(([callId, file]): AgentEvent[] => [
      { type: 'tool-call', callId, name: 'Read', input: { file_path: file } },
      { type: 'tool-result', callId, output: 'export {}', isError: false }
    ]),
    { type: 'tool-call', callId: 'dt4', name: 'Grep', input: { pattern: 'local.json', path: 'src' } },
    { type: 'tool-result', callId: 'dt4', output: 'src/config/paths.ts:12', isError: false },
    { type: 'assistant-text', text: 'The loader reads `paths.local` only when `NODE_ENV` is `development`, so a test run never sees `config.local.json`.', delta: false, msgId: 'dt-m1', blockIndex: 0 },
    { type: 'tool-call', callId: 'dt5', name: 'Bash', input: { command: 'bun test src/config', description: 'Run the config tests' } }
  ] as AgentEvent[]
} as const

/** Orchestration: three agents in different states, one of them waiting on his approval. The server writes `opening`,
 *  then each agent (and TC_TEST_FLEET=large's nine more), then `spawned`. */
export const ORCHESTRATION = {
  id: 'ios-orch',
  title: 'Ship the iOS thread screens',
  threadType: 'orchestration',
  opening: [
    { type: 'user-text', text: 'Build the shell and the thread screens in parallel, then have a reviewer read both.', newPass: true },
    answer('o1', 'Spawning three agents: the shell, the screens, and a reviewer once both land.'),
    { type: 'tool-call', callId: 'sp1', name: 'mcp__orchestrator__spawn_agent', input: { agents: [{ task: 'Build the shell' }, { task: 'Build the thread screens' }, { task: 'Review both' }] } }
  ] as AgentEvent[],
  agents: [
    {
      id: 'ios-orch-a1',
      agentType: 'implementer',
      title: 'Build the shell',
      rows: [
        { type: 'user-text', text: 'Build the shell: Home, Inbox, Search, Settings.' },
        todos('a1t', [['Design tokens', 'completed'], ['Home', 'in_progress'], ['Inbox and Search', 'pending']]),
        ...edit('a1e', 'ios/TempCode/Sources/Shell/HomeView.swift', 140, 0, [{ kind: 'add', number: 1, text: 'import SwiftUI' }]),
        { type: 'tool-call', callId: 'a1b', name: 'Bash', input: { command: 'xcodebuild build -scheme TempCode' }, preview: { kind: 'shell', title: 'xcodebuild build -scheme TempCode' } },
        status('running')
      ]
    },
    {
      id: 'ios-orch-a2',
      agentType: 'reviewer',
      title: 'Review the fold',
      rows: [
        { type: 'user-text', text: 'Review the fold against the desktop rules.' },
        ...read('a2r', 'ios/TempCodeClient/Sources/TempCodeClient/Rendering/ThreadFold.swift'),
        { type: 'approval-request', requestId: 'a2ap', toolName: 'Bash', title: 'rm -rf ios/TempCodeClient/.build', input: { command: 'rm -rf ios/TempCodeClient/.build' } },
        status('waiting')
      ]
    },
    {
      id: 'ios-orch-a3',
      agentType: 'explorer',
      title: 'Find the row sizes',
      rows: [
        { type: 'user-text', text: 'Find the row sizes the desktop uses.' },
        ...read('a3r', 'src/renderer/src/surfaces/threads/bits.tsx'),
        answer('a3s', 'Rows are 44 pt minimum; the status dot is 6 px.'),
        { type: 'turn-complete', costUsd: 0.03 },
        status('idle')
      ]
    }
  ] as SeedChild[],
  spawned: [
    // The host stamps each child on the call that spawned it: one step per child.
    { type: 'agent-spawned', childSessionId: 'ios-orch-a1' },
    { type: 'agent-spawned', childSessionId: 'ios-orch-a2' },
    { type: 'agent-spawned', childSessionId: 'ios-orch-a3' },
    { type: 'tool-result', callId: 'sp1', output: 'Spawned 3 agents', isError: false },
    { type: 'tool-call', callId: 'w1', name: 'mcp__orchestrator__wait_for_agent', input: { agentIds: ['ios-orch-a1', 'ios-orch-a2', 'ios-orch-a3'], mode: 'all' } },
    status('running')
  ] as AgentEvent[]
} as const

/** Implementation: two passes, todos in every status (its board), edits with stats, an undecided approval, a closing
 *  report. Rows as a function: the landing notices stamp the time they are written. */
export const DARK_MODE = {
  id: 'ios-impl',
  title: 'Add dark mode to the settings screen',
  threadType: 'implementation',
  rows: (): AgentEvent[] => [
    { type: 'user-text', text: 'Add dark mode to the settings screen. Follow the theme tokens in src/settings/Theme.ts.', model: 'claude-sonnet-5-5', reasoning: 'medium', newPass: true },
    ...think('i1', 'The theme file holds the tokens; the view reads them through a hook. Three steps: tokens, the toggle, tests.'),
    todos('t1', [['Add the dark palette to Theme.ts', 'in_progress'], ['Wire the toggle in SettingsView', 'pending'], ['Run the settings tests', 'pending']]),
    ...read('r1', 'src/settings/Theme.ts', 'export const light = { bg: "#fff", fg: "#111" }\nexport const theme = light\n'),
    ...edit('e1', 'src/settings/Theme.ts', 12, 3, [
      { kind: 'context', number: 1, text: 'export const light = { bg: "#fff", fg: "#111" }' },
      { kind: 'add', number: 2, text: 'export const dark = { bg: "#000", fg: "#eee" }' },
      { kind: 'del', number: 3, text: 'export const theme = light' },
      { kind: 'add', number: 3, text: 'export const theme = (mode: "light" | "dark") => (mode === "dark" ? dark : light)' }
    ]),
    answer('i2', 'The palette is in. Now the toggle.'),
    todos('t2', [['Add the dark palette to Theme.ts', 'completed'], ['Wire the toggle in SettingsView', 'in_progress'], ['Run the settings tests', 'pending']]),
    ...read('r2', 'src/settings/SettingsView.tsx'),
    ...edit('e2', 'src/settings/SettingsView.tsx', 24, 8, [
      { kind: 'context', number: 40, text: '  return (' },
      { kind: 'del', number: 41, text: '    <Section title="Appearance" />' },
      { kind: 'add', number: 41, text: '    <Section title="Appearance">' },
      { kind: 'add', number: 42, text: '      <Toggle label="Dark mode" value={mode === "dark"} onChange={toggle} />' },
      { kind: 'add', number: 43, text: '    </Section>' }
    ]),
    ...edit('e3', 'src/settings/SettingsView.tsx', 2, 0, [
      { kind: 'add', number: 1, text: 'import { Toggle } from "../ui/Toggle"' },
      { kind: 'add', number: 2, text: 'import { useTheme } from "./useTheme"' }
    ]),
    todos('t3', [['Add the dark palette to Theme.ts', 'completed'], ['Wire the toggle in SettingsView', 'completed'], ['Run the settings tests', 'in_progress']]),
    ...shell('s1', 'bun test src/settings', ' ✓ settings (4 tests) 120ms\n\n 4 pass\n 0 fail\n'),
    todos('t4', [['Add the dark palette to Theme.ts', 'completed'], ['Wire the toggle in SettingsView', 'completed'], ['Run the settings tests', 'completed']]),
    answer('i3', 'Dark mode is in.\n\n- `Theme.ts` exports a `dark` palette and `theme(mode)`\n- `SettingsView` shows the toggle under **Appearance**\n- the four settings tests pass\n\nNothing else changed.'),
    { type: 'turn-complete', costUsd: 0.42, inputTokens: 18_400, outputTokens: 2_100 },
    // The pass landed through merge_branch: the gate run and the review verdict, the board's landing rows.
    { type: 'notice', kind: 'gate', message: 'Typecheck passed on ios/dark-mode', gate: { step: 'typecheck', branch: 'ios/dark-mode', ok: true, log: '$ bun run typecheck\n✓ typecheck 14s', at: Date.now() - 90_000 } },
    { type: 'notice', kind: 'review', message: 'Reviewed by GPT-6.1 Sol: no blocking findings (1 minor)', review: { runId: 'r1', reviewerId: 'ios-impl-review', provider: 'codex', model: 'gpt-6.1-sol', outcome: 'pass', branch: 'ios/dark-mode', target: 'master', blocking: [], minor: [{ file: 'src/settings/Theme.ts', line: 3, summary: 'The mode parameter is untyped at the call site', failure_scenario: 'A caller passes "Dark" and gets the light theme', verdict: 'PLAUSIBLE' }], merged: true, pushed: true, minutes: 2.4 } },
    status('idle'),
    { type: 'user-text', text: 'Also add a "System" option that follows the OS.', newPass: true },
    todos('t5', [['Add the system option to the theme hook', 'in_progress'], ['Cover it in the settings tests', 'pending']]),
    ...edit('e4', 'src/settings/useTheme.ts', 6, 1, [
      { kind: 'del', number: 3, text: 'type Mode = "light" | "dark"' },
      { kind: 'add', number: 3, text: 'type Mode = "light" | "dark" | "system"' },
      { kind: 'add', number: 4, text: 'const system = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")' }
    ]),
    { type: 'approval-request', requestId: 'ap1', toolName: 'Bash', title: 'bun run build', input: { command: 'bun run build' } },
    status('waiting')
  ]
} as const

// ── what only the pad set seeds (TC_TEST_PAD_SEEDS=1) ───────────────────

/** The chat the pad's Changes rows open: "Why does the gateway refuse http for Codex?" (ios-chat, seeded inline in
 *  the server with one edit). */
export const GATEWAY_CHAT = { id: 'ios-chat', title: 'Why does the gateway refuse http for Codex?' } as const

/** A second turn on that chat that makes the fix: edits on four paths in two folders, gateway.ts twice, so the
 *  panel's Changes lists several files (one summed over two edits) and a diff can open beside. */
export function gatewayEditRows(): AgentEvent[] {
  return [
    { type: 'user-text', text: 'Make the fix and say so in the docs.' },
    status('running'),
    ...edit('pe1', 'src/main/server/gateway.ts', 14, 3, [
      { kind: 'context', number: 210, text: 'export async function scopedCodexUrl(threadId: string): Promise<string> {' },
      { kind: 'del', number: 211, text: '  return `http://127.0.0.1:${port}/~t=${threadId}`' },
      { kind: 'add', number: 211, text: '  const listener = await httpsListenerFor(threadId)' },
      { kind: 'add', number: 212, text: '  return `https://127.0.0.1:${listener.port}`' }
    ]),
    ...edit('pe2', 'src/main/server/endpoint.ts', 3, 1, [
      { kind: 'del', number: 41, text: '  if (provider === "codex") return gateway.scopedCodexUrl(threadId)' },
      { kind: 'add', number: 41, text: '  if (provider === "codex") return await gateway.scopedCodexUrl(threadId)' }
    ]),
    ...edit('pe3', 'src/main/server/gateway.ts', 6, 0, [
      { kind: 'add', number: 230, text: '// A WebSocket upgrade on a thread port gets 426: codex falls back to its HTTP stream.' },
      { kind: 'add', number: 231, text: 'listener.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 426 Upgrade Required\\r\\n\\r\\n"))' }
    ]),
    ...edit('pe4', 'src/main/server/gateway.test.ts', 22, 0, [
      { kind: 'add', number: 88, text: 'it("gives each codex thread its own https port", async () => {' },
      { kind: 'add', number: 89, text: '  expect(new URL(await scopedCodexUrl("t1")).protocol).toBe("https:")' },
      { kind: 'add', number: 90, text: '})' }
    ]),
    ...edit('pe5', 'docs/agents/provider-traffic.md', 4, 1, [
      { kind: 'del', number: 52, text: 'Codex threads share the gateway port.' },
      { kind: 'add', number: 52, text: 'Each Codex thread owns an https port: the port is the scope.' }
    ]),
    answer('pe6', 'The gateway gives each codex thread its own https port and refuses upgrades on it; the test and the doc follow.'),
    { type: 'turn-complete', costUsd: 0.07, inputTokens: 7_400, outputTokens: 900 },
    status('idle')
  ]
}

/** What the Work thread "Spring LAN check-in" wrote, as its Results (the pad's panel on Results). */
export function padWorkResults(sessionId: string, workspaceId: string): { id: string; sessionId: string; workspaceId: string; kind: string; summary: string; account: string; undo?: unknown }[] {
  return [
    { id: 'pad-r1', sessionId, workspaceId, kind: 'cells', summary: 'Added Check-in time', account: 'Spring LAN registration', undo: { pillar: 'forms', verb: 'remove_field', args: { id: 'f2' } } },
    { id: 'pad-r2', sessionId, workspaceId, kind: 'doc', summary: 'Moved check-in to the south doors', account: 'Spring LAN floor plan' },
    { id: 'pad-r3', sessionId, workspaceId, kind: 'cells', summary: 'Marked 12 players checked in', account: 'Spring LAN sign-ups' }
  ]
}

/** Writes the Work thread's Results through the control panel's `/work-held`, as the work set writes its own. */
export async function seedPadWork(ready: WorkSeedReady, ids: { sessionId: string; workspaceId: string }): Promise<string[]> {
  const results = padWorkResults(ids.sessionId, ids.workspaceId)
  const written = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], results }) })
  if (!written.ok) return [`FAIL pad results: /work-held answered ${written.status}: ${await written.text()}`]
  return [`OK pad ${results.length} results on the Work thread`]
}

// ── the Inbox's two states (POST /pad {"inbox": …}) ─────────────────────
// Today's shell shots head the Inbox with a failed read and four "This key reads the inbox but cannot refresh it."
// lines: the phone's read-only key on each of four answering hosts, three of them the relayed hosts the server seeds
// (and the asleep one's read fails). The pad set has neither: it pairs with the work set's admin key and runs with no
// relayed host (TC_TEST_NO_RELAY), so its Inbox starts healthy. `faults` gives this host the faults it can have of its
// own, in its own words (src/main/server/githubInbox.ts): GitHub unreachable and a read error on each repository,
// one line each in the Inbox; `healthy` writes the seeded snapshot back as it was.

export const PAD_INBOX_STATES = ['healthy', 'faults'] as const
export type PadInbox = (typeof PAD_INBOX_STATES)[number]
export const isPadInbox = (v: unknown): v is PadInbox => PAD_INBOX_STATES.includes(v as PadInbox)

/** The snapshot rows and the auth line for a state, from the repos the server seeded at startup. */
export function padInbox(state: PadInbox, seeded: GithubInboxRepo[]): { repos: GithubInboxRepo[]; auth: GithubInboxAuth } {
  if (state === 'healthy') return { repos: seeded.map((r) => ({ ...r, error: null })), auth: { state: 'ok', message: '' } }
  return {
    repos: seeded.map((r) => ({ ...r, error: 'GitHub could not read this repository' })),
    auth: { state: 'error', message: 'Could not reach GitHub.' }
  }
}

/** The warning lines one host's snapshot puts at the head of the Inbox (InboxModel.notices for a single host). */
export function inboxWarnings(snapshot: { repos: GithubInboxRepo[]; auth: GithubInboxAuth }): string[] {
  const out: string[] = []
  if (snapshot.auth.state !== 'ok' && snapshot.auth.message) out.push(snapshot.auth.message)
  for (const r of snapshot.repos) if (r.error) out.push(`${r.repo}: ${r.error}`)
  return out
}

/**
 * The pad set's hosted editor (files-document: Regional trip/Travel memo.tcdoc beside its comments). An isolated
 * Mac host serves no page a phone can open (`servesPublic`, work/service/config.ts), so the memo's ticket was refused
 * ("A phone can’t reach this computer’s editor") and Quick Look's sketch of it stood in its place. The server gets the
 * hosted pages built for it and a loopback origin the simulator reaches, as scripts/e2e-phone-hosted.ts runs it.
 */
export function padHostedEnv(hosted: string, port: number): Record<string, string> {
  return { TC_TEST_HOSTED_DIR: hosted, TEMP_CODE_WORK_PORT: String(port), TEMP_CODE_WORK_PUBLIC_ORIGIN: `http://127.0.0.1:${port}` }
}

/** Builds the hosted pages into `${dir}/hosted` (or takes `TC_HOSTED_DIR`) and a free port: the env, or why not. */
export async function padHosted(repo: string, dir: string): Promise<{ env: Record<string, string>; line: string }> {
  // A run of chosen rows without the document needs no hosted pages; a build kept from an earlier run is used again
  // (TC_HOSTED_REBUILD=1 builds anew).
  const rows = (process.env.TC_PAD_ROWS ?? '').split(/\s+/).filter(Boolean)
  if (rows.length && !rows.includes('files-document')) return { env: {}, line: 'hosted pages not needed by the chosen rows' }
  let hosted = process.env.TC_HOSTED_DIR ?? ''
  if (!hosted) {
    hosted = join(dir, 'hosted')
    mkdirSync(hosted, { recursive: true })
  }
  if (!process.env.TC_HOSTED_DIR && (process.env.TC_HOSTED_REBUILD === '1' || !existsSync(join(hosted, 'guest', 'index.html')))) {
    const built = spawnSync(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), 'build', '--config', resolve(repo, 'scripts/hosted.vite.config.ts')], { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, TEMP_CODE_HOSTED_OUT: hosted } })
    if (built.status !== 0) return { env: {}, line: 'NOT RUN hosted pages: the build failed; a document opens in Quick Look' }
  }
  if (!existsSync(join(hosted, 'guest', 'index.html'))) return { env: {}, line: `NOT RUN hosted pages: ${hosted} holds no guest/index.html` }
  const port = await new Promise<number>((ok, bad) => {
    const s = createServer()
    s.once('error', bad)
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port
      s.close(() => ok(p))
    })
  })
  return { env: padHostedEnv(hosted, port), line: `OK hosted pages from ${hosted} on http://127.0.0.1:${port}` }
}
