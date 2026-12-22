import { setJobBrief } from './eta/like'
import { expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { setAppBridge } from './apptools'
import { designSystemPointer, type DesignSystem } from '@shared/designSystem'
import { designSystemNote, systemPromptMechanics, threadPreamble } from './threads'
import { CATALOG, type ProviderId } from '@shared/catalog'

const session = (threadType: SessionMeta['threadType']): SessionMeta =>
  ({
    id: 'thread-1',
    provider: 'claude',
    model: 'claude-fable-5-1',
    threadType,
    planPath: '/tmp/plan.md',
    projectId: null,
    cwd: '/tmp/not-a-repo',
    permission: 'ask'
  }) as unknown as SessionMeta

it('a chat asks only for what it cannot find out, and one handoff question at most', () => {
  const text = threadPreamble(session('chat')) ?? ''
  expect(text).toContain('names no thread type (and you did not just name research), ask exactly one question — which thread type')
  expect(text).toContain('NEVER ask whether to start a thread')
  expect(text).toContain('seedThreadIds: ["thread-1"]')
  expect(text).not.toContain('liberally')
  expect(text).not.toContain('offer to start a planning thread')
  // The batching nudge is what made chats bolt a handoff onto a real question.
  expect(text).not.toContain('gathering every decision')
  expect(text).toContain('AskUserQuestion')
})

it("a code chat makes a small fix itself and lands it on the project's branch; a Work chat makes none", () => {
  const text = threadPreamble(session('chat')) ?? ''
  expect(text).not.toContain('nothing here is a deliverable')
  expect(text).toContain("Make a small fix the user asks for here: land it on the project's branch in the project's own checkout")
  // The one handoff question is for more than a small fix.
  expect(text).toContain('go ahead with more than a small fix and names no thread type')
  expect(threadPreamble({ ...session('chat'), scope: 'work' } as SessionMeta) ?? '').not.toContain('small fix')
})

it('a chat names a research-shaped ask as a research job without asking, and a following "go" means research', () => {
  const text = threadPreamble(session('chat')) ?? ''
  expect(text).toContain("this is a research thread's job")
  expect(text).toContain('A statement, never a question')
  expect(text).toContain('A "go" right after you said the ask is a research job names research')
  expect(text).toContain('research runs on claude')
  expect(text).toContain('NEVER ask whether to start a thread')
})

it("an implementation thread's spawn table marks Fable orchestrators-only and points at app_start_thread; an orchestration thread sees it plain", async () => {
  // A claude thread reads the table in its system prompt alone (orchestration.ts mechanicsFor); its first message repeats none of it.
  const { implementerSpawnPrompt } = await import('./orchestration')
  const impl = implementerSpawnPrompt(session('implementation'))
  expect(threadPreamble(session('implementation'))).not.toContain('orchestrators only')
  expect(impl).toContain('claude-fable-5-1 (low|medium|high|xhigh|max) +1m (orchestrators only)')
  expect(impl).toContain('Models marked orchestrators-only cannot be spawned as subagents from here; app_start_thread may still start them as threads')
  expect(impl).toContain('claude-opus-5-5 (low|medium|high|xhigh|max) +1m\n')
  // An orchestration thread on a non-claude harness reads the same table as a preamble, unmarked.
  const orch = threadPreamble({ ...session('orchestration'), provider: 'codex' } as SessionMeta) ?? ''
  expect(orch).toContain('claude-fable-5-1 (low|medium|high|xhigh|max) +1m\n')
  expect(orch).not.toContain('orchestrators only')
})

it('a planning thread still batches every ready decision into one call', () => {
  const text = threadPreamble(session('planning')) ?? ''
  expect(text).toContain('gathering every decision that is ready into one call')
})

it('a research thread synthesizes from files, never stops an explorer, and has a numeric done floor', () => {
  const text = threadPreamble(session('research')) ?? ''
  expect(text).toContain('at least 3 finished angles')
  expect(text).toContain('15 distinct cited sources')
  expect(text).toContain('file paths count as sources')
  expect(text).toContain('NEVER interrupt_agent an explorer')
  expect(text).toContain('SYNTHESIZE FROM THE FILES')
  expect(text).toContain('never name output paths yourself')
  expect(text).toContain('ONE Limits section')
  expect(text).toContain('call cite_source')
  expect(text).toContain('read the report and the findings files first')
  // Research is web, codebase, or both — the web-only framing is gone.
  expect(text).not.toContain('Your sources are the web')
  expect(text).not.toContain('not this codebase')
  expect(text).not.toContain('cannot fetch pages')
  const codex = threadPreamble({ ...session('research'), provider: 'codex' }) ?? ''
  expect(codex).toContain('cannot fetch pages')
  expect(codex).toContain('spawn claude explorers')
})

// ── project context: reports at the workspace root ─────────────────

it('the project context lists reports from the reports root by absolute path', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { projectContext } = await import('./threads')
  const root = await mkdtemp(join(tmpdir(), 'tc-ctx-'))
  try {
    const wsPath = join(root, 'repo')
    const dir = join(wsPath, '.temp-code', 'reports')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'r1.md'),
      '---\ntitle: Leagues v2\ndate: 2026-10-06\nstatus: complete\n---\n# Leagues\n'
    )
    const s = { ...session('implementation'), cwd: join(root, 'worktree') }
    const project = {
      id: 'p1',
      workspaceId: 'ws1',
      name: 'feature',
      mode: 'worktree' as const,
      branch: 'tc/feature',
      cwd: s.cwd,
      archived: false,
      createdAt: 1
    }
    const text = projectContext(s, project, 'repo', [], wsPath)
    expect(text).toContain(`"Leagues v2" (2026-10-06, complete) — ${join(dir, 'r1.md')}`)
    expect(text).toContain(`- ${dir}/ — research reports`)
    // Without a reports root the cwd is searched, and this one has none.
    expect(projectContext(s, project, 'repo', [])).not.toContain('research reports')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a project-plan thread surveys the whole project, keeps the five sections, and never starts a build', () => {
  const text = threadPreamble(session('project-plan')) ?? ''
  expect(text).toContain('PROJECT PLAN thread')
  expect(text).toContain('survey the WHOLE project')
  expect(text).toContain('spawn explorers')
  for (const section of ['## Goals', '## Current state', '## Milestones', '## Risks', '## Open questions']) {
    expect(text).toContain(section)
  }
  expect(text).toContain('### [ ] 1. <title>')
  expect(text).toContain('- Done when:')
  expect(text).toContain('Never tick a milestone yourself')
  expect(text).toContain('call plan_complete once')
  expect(text).toContain('never start an implementation or planning thread from here')
  expect(text).toContain('AskUserQuestion')
})

it('a Muse thread with the bridge gets the app tools note, never the "do not reach" sentence', () => {
  const muse = { ...session('implementation'), provider: 'muse', model: 'muse-spark-1.3' } as SessionMeta
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    const text = threadPreamble(muse) ?? ''
    expect(text).toContain('You run inside the temp-code app and can operate it')
    expect(text).not.toContain('do not reach this harness')
  } finally {
    setAppBridge(null)
  }
  // With no bridge the sentence stands, as for codex.
  expect(threadPreamble(muse) ?? '').toContain('do not reach this harness')
})

// ── a Work thread's words: no branches, commits, merges, codebase or code-only thread types ──
// (planning and implementation are Work types too since H3: a job's plan and the thread that carries it out)

const work = (threadType: SessionMeta['threadType']): SessionMeta => ({ ...session(threadType), scope: 'work' }) as SessionMeta
const CODE_WORDS = /\b(branch(es)?|commit(s|ted)?|merge[sd]?|merge_branch|codebase|project-plan|orchestration|git|worktree|prod changes)\b/i

const CODE_HANDOFFS = `Make a small fix the user asks for here: land it on the project's branch in the project's own checkout (a temporary worktree is fine: land it, then remove it), never on another branch.
Handoffs: when the user says to go ahead and names a thread type (plan / implement / research / prototype), start that thread NOW with app_start_thread (threadType 'planning' / 'implementation' / 'research' / 'prototype'; research runs on claude) with seedThreadIds: ["thread-1"] so it starts from this conversation — no confirmation, no summary of what you are about to do. A "go" right after you said the ask is a research job names research.
When the user says to go ahead with more than a small fix and names no thread type (and you did not just name research), ask exactly one question — which thread type — and start it on their answer. That is the only handoff question allowed.
Confirm only destructive or outward-facing actions: prod changes, deletes, sending things.`
const CODE_APP_NOTE = `app_start_thread creates a new thread and sends its first message (threadType, provider/model/reasoning, optional planPath and seedThreadIds — this thread's id is thread-1). Start a thread ONLY when the user asked for it or agreed to the handoff; every new thread appears in the UI immediately. A planning thread you start reports back to you here when its plan is complete (and whether a build started), the way a subagent's settle does.`

it('a Work chat hands off to research, a chat, a plan or a build and names no prod changes; a code chat reads as before', () => {
  const code = threadPreamble(session('chat')) ?? ''
  expect(code).toContain(CODE_HANDOFFS)
  const text = threadPreamble(work('chat')) ?? ''
  expect(text).not.toMatch(CODE_WORDS)
  expect(text).toContain("start a research thread NOW with app_start_thread (threadType 'research'; research runs on claude) with seedThreadIds: [\"thread-1\"]")
  expect(text).toContain("When the user asks for a fresh chat, a plan of the job, a thread that does it or looks to pick from, start one the same way (threadType 'chat' / 'planning' / 'implementation' / 'prototype').")
  expect(text).toContain('Confirm only destructive or outward-facing actions: deletes, sending things.')
  expect(text).not.toContain('ask exactly one question — which thread type')
})

it("a Work research thread draws on the web and the job's own files; a code research thread reads as before", () => {
  const code = threadPreamble(session('research')) ?? ''
  expect(code).toContain('a durable, cited report: the live web, this codebase, or both, whatever the question needs.')
  expect(code).toContain('15 distinct cited sources — for codebase questions, file paths count as sources.')
  const text = threadPreamble(work('research')) ?? ''
  expect(text).not.toMatch(CODE_WORDS)
  expect(text).toContain("a durable, cited report: the live web, the job's own files (mail, documents, the files in its workspace folder), or both, whatever the question needs.")
  expect(text).toContain("15 distinct cited sources — file paths of the job's own files count as sources.")
})

it("a Work thread's app tools note reads as a code thread's: it starts plans, and a plan reports back", () => {
  expect(threadPreamble(session('chat'))).toContain(CODE_APP_NOTE)
  expect(threadPreamble(work('chat'))).toContain(CODE_APP_NOTE)
})

it('a Work plan is the steps of a job and what each needs from the user, completed by plan_complete; a code plan reads as before', () => {
  const code = threadPreamble(session('planning')) ?? ''
  expect(code).toContain('Your deliverable is a plan document, not code.')
  expect(code).toContain('## Approach')
  const text = threadPreamble(work('planning')) ?? ''
  expect(text).not.toMatch(CODE_WORDS)
  expect(text).toContain("read the job's own material FIRST (its mail, documents, the files in its folder, the threads before this one)")
  expect(text).toContain('## Tasks (a markdown checklist, `- [ ] task`, one per step of the job in order')
  expect(text).toContain('one line on what it needs from the user: a decision, a sign-in, a file, a press on a held send')
  expect(text).toContain('call the plan_complete app tool ONCE')
  expect(text).toContain('the app starts the build thread itself')
  expect(text).toContain('Write the full plan to /tmp/plan.md')
  expect(text).toContain('AskUserQuestion')
})

it('a Work build keeps the task list and the pass, with no git rules and no merge note, and its outward acts held; a code build reads as before', () => {
  const list = 'A FOLLOW-UP message after your list finished is a NEW round of work'
  for (const planPath of ['/tmp/plan.md', null]) {
    const code = threadPreamble({ ...session('implementation'), planPath } as SessionMeta) ?? ''
    expect(code).toContain('Git discipline:')
    expect(code).toContain(list)
    const text = threadPreamble({ ...work('implementation'), planPath } as SessionMeta) ?? ''
    expect(text).not.toMatch(CODE_WORDS)
    expect(text).not.toContain('Merging:')
    expect(text).toContain(list)
    expect(text).toContain('Keep exactly one item in_progress')
    expect(text).toContain('Every send, post, share, publish or delete still goes through the hold: ')
    expect(text).toContain('The ONLY way to run another model is the spawn_agent tool')
  }
  expect(threadPreamble(work('implementation'))).toContain("tick them (`- [x]`) in the plan file")
  expect(threadPreamble({ ...work('implementation'), planPath: null } as SessionMeta)).toContain("the job's notes and the material the request names")
})

it('a Work chat bridged to codex reads the Work notes mechanics; a code one the code mechanics', async () => {
  const { NOTES_MECHANICS, WORK_NOTES_MECHANICS } = await import('./notesPrompts')
  setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
  try {
    const codex = (s: SessionMeta): string => threadPreamble({ ...s, provider: 'codex' } as SessionMeta) ?? ''
    expect(codex(session('chat'))).toContain(NOTES_MECHANICS)
    const text = codex(work('chat'))
    expect(text).toContain(WORK_NOTES_MECHANICS)
    expect(text).not.toContain(NOTES_MECHANICS)
    expect(text).not.toMatch(CODE_WORDS)
  } finally {
    setAppBridge(null)
  }
})

it("a Work project plan surveys the job in the sections the plan's reader keeps, and ticks nothing by a landing; a code one reads as before", async () => {
  const code = threadPreamble(session('project-plan')) ?? ''
  expect(code).toContain('read the project context (PROJECT.md, the journal, threads/INDEX.md, the docs) and the codebase FIRST')
  expect(code).toContain('Never tick a milestone yourself: the app ticks it when its implementation lands.')
  const text = threadPreamble(work('project-plan')) ?? ''
  expect(text).not.toMatch(CODE_WORDS)
  expect(text).toContain('You are running a PROJECT PLAN thread for a job')
  expect(text).toContain("read the job's own material FIRST (its mail, documents, the files in its folder, the threads before this one)")
  // The same five sections and milestone line the parser and the options card read (shared/projectPlan.ts).
  for (const heading of ['## Goals', '## Current state', '## Milestones', '## Risks', '## Open questions']) expect(text).toContain(heading)
  expect(text).toContain('`### [ ] 1. <title>`')
  expect(text).toContain('Tick a milestone only when the user tells you it is done')
  expect(text).toContain('call plan_complete once')
  expect(text).toContain('never start a thread from here')
  expect(text).toContain('Write the plan to /tmp/plan.md')
  const { projectPlanSpawnPrompt } = await import('./orchestration')
  expect(projectPlanSpawnPrompt(session('project-plan'))).toContain('Spawn explorers to map the\ncodebase, the docs and the open work in parallel')
  const spawn = projectPlanSpawnPrompt(work('project-plan'))
  expect(spawn).toContain('Spawn explorers to read its\nmail, its documents and the open work in parallel')
  expect(spawn).not.toMatch(/codebase|merge|branch/)
})

it("a Work prototype's looks are pages and pictures in its own folder, with no repo to build in, and its pick starts the job's build; a code one reads as before", async () => {
  const code = threadPreamble(session('prototype')) ?? ''
  expect(code).toContain('ONE scratch branch in its own git worktree')
  const text = threadPreamble(work('prototype')) ?? ''
  expect(text).not.toMatch(CODE_WORDS)
  expect(text).not.toMatch(/dev server|repo\b|Storybook|PR\b/)
  expect(text).toContain('You are running a PROTOTYPE thread for a job')
  expect(text).toContain("Each look is a self-contained HTML page or a picture, saved in this thread's folder.")
  expect(text).toContain('Pin each look with pin_look')
  expect(text).toContain('call build_look with it: it starts the thread that makes the real thing in this job')
  expect(text).toContain('Every send, post, share, publish or delete still goes through the hold: ')
  // What its looks are made from: the job's own brand and templates, or the workspace's setting where it names one.
  expect(text).toContain("find what this job's things are made from before you draw anything: a brand guide, a template")
  const named = threadPreamble(work('prototype'), { designSystem: { name: 'Kobra on Base UI', docs: ['docs/DESIGN.md'], preview: '', sizes: [], themes: [] } }) ?? ''
  expect(named).toContain('this workspace builds with Kobra on Base UI')
  const { prototypeSpawnPrompt } = await import('./orchestration')
  expect(prototypeSpawnPrompt(session('prototype'))).toContain("the scratch worktree's path")
  const spawn = prototypeSpawnPrompt(work('prototype'))
  expect(spawn).toContain("a file of its own in this thread's\nfolder")
  expect(spawn).not.toMatch(/worktree|commit|merge/)
})

it("a Work chat's spawn example is a job's mail and documents; a code chat's is mapping code", async () => {
  const { chatSpawnPrompt } = await import('./orchestration')
  expect(chatSpawnPrompt(session('chat'))).toContain('sharpen the discussion — mapping\nexisting code, an experiment, an independent second opinion — and\n')
  const text = chatSpawnPrompt(work('chat'))
  expect(text).toContain('sharpen the discussion — reading through a long mail thread or a folder of documents, an experiment')
  expect(text).not.toContain('existing code')
})

it("a Work thread's project context names no branch, plan files or merges; a code thread's reads as before", async () => {
  const { projectContext } = await import('./threads')
  const project = { id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local' as const, branch: 'master', cwd: '/tmp/not-a-repo', archived: false, createdAt: 1 }
  const code = projectContext(session('chat'), project, 'repo', [])
  expect(code).toContain('This thread belongs to project "app" (workspace "repo", branch master).')
  expect(code).toContain('- plan-*.md — plan documents.\n')
  expect(code).toContain('(a decision, a plan written, work merged, an approach abandoned)')
  const text = projectContext(work('chat'), project, 'repo', [])
  expect(text).toContain('This thread belongs to project "app" (workspace "repo").')
  expect(text).toContain('(a decision, a document or file finished, an approach abandoned)')
  expect(text).not.toContain('plan-*.md')
  expect(text).not.toMatch(CODE_WORDS)
})

it("a thread in a private worktree is told where the project's journal and transcripts are, whole, and a repo it opened reads as that repo's project (rows 28, 29)", async () => {
  const { projectContext } = await import('./threads')
  const project = { id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local' as const, branch: 'master', cwd: '/repos/app', archived: false, createdAt: 1 }
  const mark = { host: 'h', workspaceId: 'job', by: 'thread' as const, projectSector: 'cosmic' }
  const past = { ...session('chat'), id: 'past1', title: 'Old fix' }
  const text = projectContext({ ...session('implementation'), id: 'reader', cwd: '/private/link-1', linkFrom: mark }, project, 'repo', [past])
  expect(text).toMatch(/"Old fix" \(.*\) — \/repos\/app\/\.temp-code\/threads\/past1-/)
  expect(text).toContain('Shared context lives in /repos/app/.temp-code/ —')
  expect(text).toContain('append ONE line to /repos/app/.temp-code/PROJECT.md under ## Log:')
  expect(text).not.toContain('/private/link-1')
  expect(text).toContain("put nothing of the job's mail, files or people there")
  const opened = projectContext(work('chat'), project, 'repo', [], undefined, undefined, true)
  expect(opened).toContain('The repo you opened is project "app" (workspace "repo", branch master).')
  expect(opened).toContain('- plan-*.md — plan documents.\n')
  expect(opened).toContain("put nothing of the job's mail, files or people there")
  // Every name resolves from any folder, and the threads no file here holds are named where they are.
  for (const file of ['threads/INDEX.md', 'PROJECT.md']) expect(text).toContain(`- /repos/app/.temp-code/${file} — `)
  expect(text).not.toContain('other computers')
  const linked = { ...project, linkId: 'pl_1' }
  expect(projectContext(session('chat'), linked, 'repo', [])).toContain("app_list_threads with hosts 'all' lists them.")
  expect(projectContext(work('chat'), linked, 'repo', [], undefined, undefined, true)).toContain("hosts 'all' and allProjects true")
})

it('a prototype builds looks from the design system on a scratch branch, pins them, and never lands or reviews unasked', () => {
  const text = threadPreamble(session('prototype')) ?? ''
  expect(text).toContain('You are running a PROTOTYPE thread')
  // The library first: the seam the workspace's design-system setting will fill (lane C4).
  expect(text).toContain(`Design system first: ${designSystemNote(session('prototype'))}`)
  expect(text).toContain('a look that hand-rolls a component the library has is wrong')
  // Real code by default, on one scratch branch in its own worktree; pictures where the repo runs nothing.
  expect(text).toContain('ONE scratch branch in its own git worktree')
  expect(text).toContain("never in the project's own checkout")
  expect(text).toContain('A look is a live page first and a picture second')
  expect(text).toContain('`ui:preview`')
  // The server stays up for Open live; with none, a screenshot file or the page itself (html_preview writes no file).
  expect(text).toContain('leave it running when you stop')
  expect(text).toContain("a screenshot file, or the page itself as pin_look's html")
  expect(text).not.toContain('html_preview makes one')
  // Looks are pinned, in rounds; the tool's own words carry its fields.
  expect(text).toContain('Pin each look with pin_look; a look you did not pin was not shown.')
  expect(text).toContain('round: 2')
  expect(text).not.toContain("master's board")
  // The house rules on landing, tests and docs are the build's: a project's preamble reaches a prototype too.
  expect(text).toContain('the house rules on landing, tests and docs are for the build, not for looks')
  // It never lands, hands the pick over, and reviews only when asked.
  expect(text).toContain('Never merge, push or open a PR from here.')
  expect(text).toContain('call build_look with it; do not build the pick here')
  expect(text).toContain("only when the brief or the master's rules ask for one")
  // No landing note, even where the project reviews before merge.
  expect(text).not.toContain('Merging: this project reviews every merge')
  // It spawns as every code thread does.
  expect(text).toContain('spawn_agent')
})

const DESIGN: DesignSystem = {
  name: 'Kobra on Base UI',
  docs: ['docs/DESIGN.md', 'src/renderer/src/components/README.md'],
  addon: 'kobra',
  preview: 'bun run ui:preview',
  sizes: [
    { name: 'Desktop', width: 1280, height: 800 },
    { name: 'Phone', width: 390, height: 844 }
  ],
  themes: [
    { name: 'Light', scheme: 'light' },
    { name: 'Dark', scheme: 'dark' }
  ]
}

it("a prototype with the workspace's design system names the library, its docs, the preview, the sizes and the themes", () => {
  const text = threadPreamble(session('prototype'), { designSystem: DESIGN }) ?? ''
  expect(text).toContain('Design system first: this workspace builds with Kobra on Base UI: its components and rules are written in docs/DESIGN.md and src/renderer/src/components/README.md, and the kobra add-on serves its components.')
  expect(text).toContain('Preview a page or a part with `bun run ui:preview`.')
  expect(text).toContain('Show each look at Desktop 1280×800 and Phone 390×844, in Light and Dark')
  expect(text).not.toContain("the repo's own docs")
  expect(designSystemNote(session('prototype'), DESIGN)).toBe(text.split('Design system first: ')[1]!.split(' Build every look')[0])
})

it('a prototype with no design system set reads as before', () => {
  const plain = threadPreamble(session('prototype'))
  expect(threadPreamble(session('prototype'), { designSystem: null })).toBe(plain)
  expect(designSystemNote(session('prototype'), null)).toBe(designSystemNote(session('prototype')))
  expect(plain).toContain("find the design system this workspace builds with before you draw anything: the repo's own docs")
})

it("an implementation thread carries the design system's one line after its opening, and nothing else changes", () => {
  const plain = threadPreamble(session('implementation')) ?? ''
  const withDesign = threadPreamble(session('implementation'), { designSystem: DESIGN }) ?? ''
  const line = designSystemPointer(DESIGN)
  expect(line).toBe("Design system: this workspace's UI is built with Kobra on Base UI (docs/DESIGN.md and src/renderer/src/components/README.md; the kobra add-on), previewed with `bun run ui:preview`. Read it before any UI work; use its components and tokens only.")
  expect(withDesign.split(line)).toHaveLength(2)
  // The one line, on its own, between the opening and the git discipline; take it out and the text is the same bytes.
  expect(withDesign.replace(`\n${line}`, '')).toBe(plain)
  expect(withDesign.indexOf(line)).toBeLessThan(withDesign.indexOf('Git discipline'))
  expect(withDesign).toContain(`\n${line}\n`)
})

it('an implementation thread with no design system set is the same bytes as before', () => {
  const plain = threadPreamble(session('implementation'))
  expect(threadPreamble(session('implementation'), { designSystem: null })).toBe(plain)
  expect(threadPreamble(session('implementation'), {})).toBe(plain)
  expect(plain).not.toContain('Design system:')
})

it('a Work implementation thread never carries the design system', () => {
  const work = { ...session('implementation'), scope: 'work' } as SessionMeta
  expect(threadPreamble(work, { designSystem: DESIGN })).toBe(threadPreamble(work))
  expect(threadPreamble(work, { designSystem: DESIGN })).not.toContain('Design system')
})

it('a long docs list names the first two alone', () => {
  const many = { ...DESIGN, docs: ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'] }
  expect(designSystemPointer(many)).toContain('(a.md and b.md; the kobra add-on)')
  expect(designSystemNote(session('prototype'), many)).toContain('written in a.md and b.md, and')
})

it("every build thread's first message asks for its minutes at the end of each task's name, on every harness, with a plan or without, in code and in Work", () => {
  // The sentence tried on thirty past briefs (thread-estimates.md §3, form F8), word for word: the host's level for each model's minutes was learned under it (eta/work.ts LEVEL_SEED, eta/track.ts ESTIMATE_WORDS).
  const line = 'End each task\'s name with your estimate of your own working minutes for it, as an agent, not a person\'s, as in "Fix the parser (6m)".'
  // The brief that follows it (eta/brief.ts): with no estimator up, its three lines with no number in them.
  const first = 'Keeping your expected time true is part of this job.'
  const landing = 'After your build tasks, list the landing as a task with its minutes, as in "Land (4m)".'
  const staged = 'After your build tasks, list each review round you expect, its fixes and the landing as tasks with minutes: "Review round 1 (10m)", "Fixes, round 1 (8m)", "Land (4m)".'
  const again = 'When scope grows, a step proves harder, findings come back or you are blocked, rename the tasks left with the minutes left and say why in your status; split a step over 30m.'
  const parent = `End a subagent's title with the minutes you expect it to take, as in "Review the payment flow (10m)".`
  setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
  try {
    for (const provider of Object.keys(CATALOG) as ProviderId[]) {
      for (const planPath of ['/tmp/plan.md', null]) {
        const build = { ...session('implementation'), provider, planPath } as SessionMeta
        const work = { ...build, scope: 'work' } as SessionMeta
        for (const [name, meta] of [['a build', build], ['a Work build', work]] as const) {
          const text = threadPreamble(meta) ?? ''
          const where = `${provider}, ${planPath ? 'from a plan' : 'from scratch'}, ${name}`
          expect(text, where).toContain(`${line}\n${first}\n${landing}\n${again}\nA FOLLOW-UP`)
          // In a batch it lists its review rounds too.
          expect(threadPreamble({ ...meta, masterId: 'm' } as SessionMeta) ?? '', where).toContain(`${line}\n${first}\n${staged}\n${again}\nA FOLLOW-UP`)
          // And each is told to give a subagent its minutes in the title.
          if (text.includes('spawn_agent tool')) expect(text, where).toContain(parent)
          else expect(text, where).toContain('no spawn tools here')
        }
      }
    }
    expect(['claude', 'codex', 'muse', 'antigravity'].every((p) => p in CATALOG)).toBe(true)
  } finally {
    setAppBridge(null)
  }
  // The other types keep no task list for him to read a time off: no ask for minutes and no brief.
  for (const type of ['chat', 'planning', 'research'] as const) {
    expect(threadPreamble(session(type)) ?? '').not.toContain('working minutes')
    expect(threadPreamble(session(type)) ?? '').not.toContain('expected time')
  }
  // The host's numbers fill the brief where it has them.
  const build = session('implementation')
  setJobBrief(() => 'Keeping your expected time true is part of this job. Jobs like it on your model: 41 min of work (15 to 118 for 8 in 10).')
  try {
    expect(threadPreamble(build)).toContain(`${line}\nKeeping your expected time true is part of this job. Jobs like it on your model: 41 min of work (15 to 118 for 8 in 10).\nA FOLLOW-UP`)
    // A fault in the estimator never costs a thread its first message, or its brief.
    setJobBrief(() => {
      throw new Error('no table')
    })
    expect(threadPreamble(build)).toContain(`${line}\n${first}\n${landing}\n${again}\nA FOLLOW-UP`)
  } finally {
    setJobBrief(null)
  }
})

it("a code thread's project context names no sibling inside the Work fence, nor its transcript (A R8-S1)", async () => {
  const { projectContext } = await import('./threads')
  const project = { id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local' as const, branch: 'master', cwd: '/tmp/not-a-repo', archived: false, createdAt: 1 }
  const plain = { ...session('implementation'), id: 'plain1', title: 'Parser', updatedAt: 2 }
  const marked = { ...session('implementation'), id: 'mark1', title: 'Export for Acme', updatedAt: 3, linkFrom: { host: 'h', workspaceId: 'job', by: 'thread' as const } }
  const text = projectContext({ ...session('chat'), id: 'reader' }, project, 'repo', [plain, marked])
  expect(text).toContain('"Parser"')
  expect(text).toContain('plain1-parser.md')
  expect(text).not.toContain('Export for Acme')
  expect(text).not.toContain('mark1')
})

it("an agy thread is told spawn_agent is its one way to start subagents, and that agy's own invoke_subagent is refused, with or without the bridge", () => {
  const agy = { ...session('implementation'), provider: 'antigravity', model: 'gemini-4-neon' } as SessionMeta
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    const text = threadPreamble(agy) ?? ''
    expect(text).toContain('The ONLY way to run another model is the spawn_agent tool from the MCP server named "app" (call it through call_mcp_tool)')
    expect(text).toContain("Never use agy's own invoke_subagent")
    expect(text).not.toContain('has no spawn tools')
  } finally {
    setAppBridge(null)
  }
  const bare = threadPreamble(agy) ?? ''
  expect(bare).toContain('This harness has no spawn tools here')
  expect(bare).toContain("Never use agy's own invoke_subagent")
  expect(bare).toContain('Do the work yourself.')
  // Other providers read what they read before.
  for (const provider of ['claude', 'codex', 'muse'] as const) expect(threadPreamble({ ...session('implementation'), provider } as SessionMeta) ?? '').not.toContain('invoke_subagent')
})

it('a Muse thread with the app bridge is told spawn_agent is its one way; without it, that it has no spawn tools', () => {
  const muse = { ...session('implementation'), provider: 'muse', model: 'muse-wonder-1.0' } as SessionMeta
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    const text = threadPreamble(muse) ?? ''
    expect(text).toContain('The ONLY way to run another model is the spawn_agent tool from the MCP server named "app" (any provider/model')
    expect(text).not.toContain('has no spawn tools')
    expect(text).not.toContain('invoke_subagent')
  } finally {
    setAppBridge(null)
  }
  expect(threadPreamble(muse) ?? '').toContain('This harness has no spawn tools here')
})

it('an agy thread reads big files by section and makes a long tool call alone, in the words agy keeps across compactions', () => {
  const agy = { ...session('chat'), provider: 'antigravity', model: 'gemini-4-neon' } as SessionMeta
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    const append = systemPromptMechanics(agy) ?? ''
    expect(append).toContain('Never read a large file whole')
    expect(append).toContain("sed -n 'A,Bp'")
    expect(append).toContain('goes alone in its reply')
    expect(systemPromptMechanics({ ...agy, provider: 'codex' } as SessionMeta) ?? '').not.toContain('Never read a large file whole')
  } finally {
    setAppBridge(null)
  }
})

it("an agy thread's own checklist carries the minutes its type's words ask for", () => {
  const agy = { ...session('implementation'), provider: 'antigravity', model: 'gemini-4-neon' } as SessionMeta
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    expect(threadPreamble(agy) ?? '').toContain('as in "Fix the parser (6m)"')
    expect(systemPromptMechanics(agy) ?? '').toContain('end each step\'s name with them, as in "Fix the parser (6m)"')
    expect(systemPromptMechanics({ ...agy, provider: 'codex' } as SessionMeta) ?? '').not.toContain('own checklist')
  } finally {
    setAppBridge(null)
  }
})

it("an agy thread with the bridge asks through ask_user_question, never its own ask_question; Muse names its request_user_input", () => {
  const agy = { ...session('planning'), provider: 'antigravity', model: 'gemini-4-neon' } as SessionMeta
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    const text = threadPreamble(agy) ?? ''
    expect(text).toContain('you MUST call the ask_user_question tool of the MCP server named "app" (through call_mcp_tool), never your own ask_question')
    expect(text).not.toContain('plain prose')
  } finally {
    setAppBridge(null)
  }
  // Without the bridge there is no card to ask through: prose, and still not agy's own tool.
  const bare = threadPreamble(agy) ?? ''
  expect(bare).toContain('ask it in plain prose and end your turn')
  expect(bare).toContain('Never use your own ask_question')
  const muse = { ...session('planning'), provider: 'muse', model: 'muse-wonder-1.0' } as SessionMeta
  expect(threadPreamble(muse) ?? '').toContain('you MUST call the request_user_input tool')
  expect(threadPreamble({ ...muse, provider: 'cursor' } as SessionMeta) ?? '').toContain('ask it in plain prose')
})

it("says the spawnable models and how to supervise once on claude, in the system prompt a compaction keeps; the bridge's harnesses read them in the first message", async () => {
  const { implementerSpawnPrompt } = await import('./orchestration')
  const claude = threadPreamble({ ...session('implementation'), planPath: null } as SessionMeta) ?? ''
  // The rule against another model's CLI and the check on stale reports stay in the first message.
  expect(claude).toContain('Subagents: NEVER shell out to another AI CLI')
  expect(claude).toContain('Never conclude that spawning is broken')
  expect(claude).toContain('End a subagent\'s title with the minutes')
  expect(claude).not.toContain('Spawnable models')
  expect(claude).not.toContain('claude-fable-5-2 (')
  // What it no longer repeats is in the system prompt of that same thread.
  const system = implementerSpawnPrompt({ ...session('implementation'), planPath: null } as SessionMeta)
  expect(system).toContain('Spawnable models')
  expect(system).toContain('Supervise without polling')
  expect(system).toContain('wait_for_agent')
  // Codex, Muse and agy have no system prompt of ours: their first message carries both.
  setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
  try {
    for (const provider of ['codex', 'muse', 'antigravity'] as const) {
      const text = threadPreamble({ ...session('implementation'), provider, model: 'x', planPath: null } as SessionMeta) ?? ''
      expect(text, provider).toContain('Spawnable models')
      expect(text, provider).toContain('supervise without polling')
    }
  } finally {
    setAppBridge(null)
  }
})
