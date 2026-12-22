import { describe, expect, it } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { entryLeak } from './check-bundle-size'
import { chainTo, entryGraph, keptImports, RENDERER_ENTRY } from './entry-graph'

/**
 * The first paint's rules, held on the source (scripts/entry-graph.ts): what
 * `bun run check:bundle` judges on the built chunks, a thread that never
 * builds can break without knowing. This reads the same lists.
 */
/** A module of Work's by name (workSwitch.ts, useWorkMentions.ts), not a workspace's or a working mark's. */
const WORK_GLUE = /\/(use)?work(?!space|ing|tree)[^/]*$/i
/** Their source, 21.8 kB on 2026-11-23, with room for a row or two; 1 kB more on 2026-11-24 for lib/workRow.ts,
 *  the one rule by which the shell's own chrome (composer, title bar, panel, menus) hides its code parts for Work;
 *  1 kB more on 2026-12-17 for the switch's rule that a remembered host counts only once its link is held; half a kB
 *  on 2026-12-22 for `isJobThread`, by which a job's thread in a repo shows the job's things. */
const WORK_GLUE_BYTES = 28_500
/** Which child each pane shows and the door to the router (lib/subagentPort.ts): 2.8 kB of source on 2026-11-30, 0.55 kB minified. The rule itself is the work-canvas chunk's (work/watch/route.ts). */
const SUBAGENT_PORT = 'src/renderer/src/lib/subagentPort.ts'
const SUBAGENT_PORT_BYTES = 3_500

describe('the renderer entry, read from source', () => {
  const root = resolve(__dirname, '..')
  const graph = entryGraph(root)

  it('reaches the first paint and stops at a dynamic import', () => {
    expect(graph.has(RENDERER_ENTRY)).toBe(true)
    expect(graph.has('src/renderer/src/App.tsx')).toBe(true)
    expect(graph.has('src/renderer/src/surfaces/chunks.ts')).toBe(true)
    // behind `import()` in surfaces/chunks.ts
    expect(graph.has('src/renderer/src/surfaces/SettingsView.tsx')).toBe(false)
    // the title bar's computer cue (lib/computerCue.ts) reads the live rows alone; the Computer section's reads and
    // the journal ride the right panel's chunk
    expect(graph.has('src/renderer/src/lib/computerCue.ts')).toBe(true)
    expect(graph.has('src/renderer/src/lib/computerSection.ts')).toBe(false)
    expect(graph.has('src/renderer/src/lib/computerHistory.ts')).toBe(false)
    // the chat cards' waits draw their frame from a leaf (surfaces/cardShapes.ts), never through the question card's
    // own code, which rides the transcript's question rows (22.8 kB, 2026-12-09)
    expect(graph.has('src/renderer/src/surfaces/transcript/cardWaits.tsx')).toBe(true)
    expect(graph.has('src/renderer/src/components/ui/question-card.tsx')).toBe(false)
  })

  it('holds no lazy surface and nothing of Work', () => {
    const leaks = [...graph.keys()].filter((id) => entryLeak(id) !== null).map((id) => chainTo(graph, id).join('\n  → '))
    expect(leaks, 'each chain runs from the entry to a module that must not be in the first paint; cut it with `import type`, a lazy chunk (surfaces/chunks.ts) or a leaf file').toEqual([])
  })

  // Tonight's builds each passed `check:bundle` alone and together took the closure 2.5 kB over (2026-11-23): what
  // of Work the first paint may hold is its registry rows (the switch, the ports a key or menu row opens a pillar
  // through), named here, and small. A pillar's view, store, keys table or icons goes in a lazy chunk; a new row
  // goes on this list with its reason in .temp-code/plans/round3/SEAMS.md "first-paint".
  it("holds of Work its registry rows alone, and keeps them small", () => {
    const glue = [...graph.keys()].filter((id) => id.startsWith('src/') && WORK_GLUE.test(id)).sort()
    expect(glue).toEqual([
      'src/renderer/src/chrome/useWorkMentions.ts',
      'src/renderer/src/lib/workPlaces.ts',
      'src/renderer/src/lib/workReturn.ts',
      'src/renderer/src/lib/workRow.ts',
      'src/renderer/src/lib/workSearchPort.ts',
      'src/renderer/src/lib/workSwitch.ts'
    ])
    const bytes = glue.reduce((sum, id) => sum + statSync(resolve(root, id)).size, 0)
    expect(bytes, 'the Work rows the first paint carries grew past their room: move what is not a row into a lazy chunk').toBeLessThanOrEqual(WORK_GLUE_BYTES)
  })

  // motion/react's `motion.*` carries layout projection and drag, some 150 kB the first paint never uses (2026-12-07):
  // a first-paint element animates through motion/lite.tsx (`m` with domAnimation) instead.
  it("draws no motion element with motion/react's full feature set", () => {
    const FULL_MOTION = /import\s*\{[^}]*\bmotion\b[^}]*\}\s*from\s*['"](motion\/react|framer-motion)['"]/
    const full = [...graph.keys()].filter((id) => id.startsWith('src/') && FULL_MOTION.test(readFileSync(resolve(root, id), 'utf8')))
    expect(full, "import { motion } from '@renderer/motion/lite'").toEqual([])
  })

  // A Work subagent's view in the chat's place (docs/agents/work-subagent-file.md) costs the first paint one port, counted
  // here by name: it imports nothing, and its source stays small. The view itself is the `work-watch` chunk.
  it('holds the subagent port alone of the subagent view, importing nothing', () => {
    expect(graph.has(SUBAGENT_PORT)).toBe(true)
    expect([...graph].filter(([, from]) => from === SUBAGENT_PORT).map(([id]) => id)).toEqual([])
    expect([...graph.keys()].filter((id) => id.includes('/work/watch/'))).toEqual([])
    expect(statSync(resolve(root, SUBAGENT_PORT)).size, 'the subagent port grew past its room: what is not the port goes in the work-watch chunk').toBeLessThanOrEqual(SUBAGENT_PORT_BYTES)
  })
})

describe('keptImports', () => {
  const kept = (text: string): string[] => keptImports('a.tsx', text)

  it('keeps an import a value reads', () => {
    expect(kept(`import { a } from './a'\nexport const b = a + 1`)).toEqual(['./a'])
    expect(kept(`import A from './a'\nexport const b = <A />`)).toEqual(['./a'])
    expect(kept(`import * as ns from './a'\nexport const b = ns.x`)).toEqual(['./a'])
    expect(kept(`import { Base } from './a'\nexport class B extends Base {}`)).toEqual(['./a'])
    expect(kept(`import './side.css'\nimport './side'`)).toEqual(['./side.css', './side'])
    expect(kept(`import { a } from './a'\nexport { a }`)).toEqual(['./a'])
    expect(kept(`import { a } from './a'\nexport const o = { a }`)).toEqual(['./a'])
  })

  it('drops an import only types read', () => {
    expect(kept(`import type { A } from './a'\nexport const b: A = 1`)).toEqual([])
    expect(kept(`import { type A } from './a'\nexport const b: A = 1`)).toEqual([])
    expect(kept(`import { A } from './a'\nexport const b: A | null = null`)).toEqual([])
    expect(kept(`import { A } from './a'\nexport const b = {} as A`)).toEqual([])
    expect(kept(`import { a } from './a'\nexport type B = typeof a`)).toEqual([])
    expect(kept(`import { A } from './a'\nexport interface B extends A {}`)).toEqual([])
    expect(kept(`import { A } from './a'\nexport class B implements A {}`)).toEqual([])
    expect(kept(`import { a } from './a'\nexport const o = { a: 1 }; export const p = o.a`)).toEqual([])
  })

  it('follows a re-export and not a type-only one, and never a dynamic import', () => {
    expect(kept(`export * from './a'\nexport { b } from './b'`)).toEqual(['./a', './b'])
    expect(kept(`export type { A } from './a'\nexport { type B } from './b'`)).toEqual([])
    expect(kept(`export const load = () => import('./lazy')`)).toEqual([])
  })
})

it("keeps One Docket's optional surfaces and schemas out of its static imports", () => {
  const graph = entryGraph(resolve(__dirname, '..'), 'src/renderer/src/oneDocket/root/OneApp.tsx')
  const renderer = 'src/renderer/src/'
  const features = renderer + 'oneDocket/features/'
  expect(graph.has(renderer + 'lib/linkMayCore.ts')).toBe(true)
  const lazy = [
    ...['browser/BrowserSeat', 'browser/Bar', 'master/MasterPage', 'project/WorktreeControl', 'reviews/ReviewSection',
      'running/RunningSection', 'running/ComputerRunning', 'running/rows',
      'newWorkspace/NewWorkspace', 'newWorkspace/SectorPicker', 'workspaceMenu/WorkspaceDialog', 'combine/AddDialog'].map(name => features + name + '.tsx'),
    features + 'project/worktree.ts',
    renderer + 'surfaces/threads/master/runPlan/MasterPlan.tsx',
    renderer + 'surfaces/computers/hostLoads.tsx',
    renderer + 'surfaces/settings/parts/SettingRow.tsx',
    renderer + 'work/views/registry.ts',
    renderer + 'work/shell/lifeos.ts',
    renderer + 'chrome/Modal.tsx',
    renderer + 'chrome/CustomizeGroupDialog.tsx',
    renderer + 'chrome/ConfirmDialog.tsx',
    renderer + 'lib/linkMay.ts',
    'node_modules/@base-ui/react/select',
    'node_modules/@base-ui/react/dialog',
    'node_modules/zod',
    ...['capabilities', 'contract-work', 'contract-work-links', 'contract-runplan', 'contract-reviews', 'contract-reviewView', 'contract-computer', 'hostLoad', 'reviewWords']
      .map(name => 'src/shared/' + name + '.ts')
  ]
  expect(lazy.filter(id => graph.has(id)).map(id => chainTo(graph, id))).toEqual([])
})
