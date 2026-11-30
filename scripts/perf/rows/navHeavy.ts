/**
 * `nav-heavy`: the seen code ↔ Work press with his two themes (variant `two`, the Work job on Mail), measured in a
 * window made heavy one thing at a time, so each thing has its own cost: a CodeMirror file open, the document padded
 * to about 5,000, 15,000 and 30,000 elements (cloned transcript rows, kept in layout), Monaco loaded with its editor
 * shown, then open but on a parked tab, then closed, and a terminal dock opened and hidden. The window is reloaded
 * between things that would otherwise stay. Every listener of the scheme event is timed in the page (SCHEME_TAP,
 * put in each new document). `NAV_HEAVY_STATES=base,monaco-shown` picks states. Records:
 * `.temp-code/plans/nav/runs/<label>/nav-heavy.json`.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PerfCtx, Row } from '../lib/row'
import { SCHEME_TAP, type Sample } from '../lib/probe'
import { paneReady, pressThread } from './code'
import { current, go, leaveJobOn, outDir, press, pressNav, RAIL, reload, setUp, sleep, toSample, until, visible, type Setup } from './navPlace'

type State = { id: string; what: string; prep: (ctx: PerfCtx, s: Setup, other: () => Promise<Setup>) => Promise<Setup> }

const count = (ctx: PerfCtx): Promise<number> => ctx.page.eval<number>(`document.querySelectorAll('*').length`)

/** Opens a file of the code workspace through Go to File, in the shown thread's tab. */
async function openFile(ctx: PerfCtx, query: string, shown: string): Promise<void> {
  await ctx.page.dismissPopups()
  await ctx.page.key('Control+p')
  await until(ctx, 'Go to File', `!!document.querySelector('[data-file-picker] input')`)
  await ctx.page.typeKeys(query)
  await until(ctx, query + ' listed', `[...document.querySelectorAll('[data-file-picker] [role="option"]')].some((o) => o.textContent.includes(${JSON.stringify(query)}))`)
  await ctx.page.key('Enter')
  await until(ctx, query + ' open', `[...document.querySelectorAll(${JSON.stringify(shown)})].some((e) => e.getClientRects().length && e.checkVisibility())`, 45_000)
}

/** Closes a file's tab by its close button (`Close <name>`, chrome/SurfaceTabs.tsx). */
async function closeFile(ctx: PerfCtx, name: string): Promise<void> {
  const at = await ctx.page.eval<{ x: number; y: number } | null>(`(() => {
    const b = [...document.querySelectorAll('button[aria-label^="Close "]')].find((x) => x.getAttribute('aria-label').includes(${JSON.stringify(name)}) && x.getClientRects().length);
    if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`)
  if (!at) throw new Error('No close button for ' + name)
  await ctx.page.hover(at)
  await sleep(200)
  await ctx.page.click(at)
  await sleep(500)
  // A file never edited closes at once; a dialog that asks is answered.
  const ask = await ctx.page.centre('button', "Don't Save").catch(() => null)
  if (ask) await ctx.page.click(ask)
}

/** Pads the shown thread's transcript with clones of its own rows, in a wrapper of its own, to `target` elements. */
const pad = (id: string, target: number): string => `(() => {
  document.querySelectorAll('[data-nav-pad]').forEach((e) => e.remove());
  const pane = document.querySelector('[data-session-drop=${JSON.stringify(id)}]');
  const rows = [...(pane?.querySelectorAll('[data-row]') ?? [])];
  if (!rows.length) return -1;
  const holder = document.createElement('div');
  holder.dataset.navPad = '';
  rows[rows.length - 1].parentElement.appendChild(holder);
  let total = document.querySelectorAll('*').length, i = 0;
  while (total < ${target} && i < 100000) {
    const clone = rows[i++ % rows.length].cloneNode(true);
    clone.removeAttribute('id');
    holder.appendChild(clone);
    total += 1 + clone.getElementsByTagName('*').length;
  }
  return document.querySelectorAll('*').length;
})()`

/** The code place shown on `s`'s thread: its tab pressed when the place came back on another one. */
async function onThread(ctx: PerfCtx, s: Setup): Promise<void> {
  if (!await ctx.page.eval(current(s.code.name))) await ctx.page.clickOn(RAIL, s.code.name)
  await until(ctx, 'the code workspace', current(s.code.name))
  const ready = await ctx.page.until('the thread', 5000, () => ctx.page.eval(paneReady(s.codeThread.id))).then(() => true, () => false)
  if (!ready) {
    await pressThread(ctx, s.codeThread)()
    await until(ctx, s.codeThread.title + ' drawn', paneReady(s.codeThread.id))
  }
}

/** A fresh document on the code thread, his themes, warmed: Mail and back once, so every press after is seen. */
async function fresh(ctx: PerfCtx, s: Setup): Promise<void> {
  await onThread(ctx, s)
  await reload(ctx)
  await ctx.page.until('the code place after the reload', 60_000, () => ctx.page.eval(current(s.code.name)))
  await onThread(ctx, s)
  await leaveJobOn(ctx, s, 'mail')
  await go(ctx, s, 'code')
}

const STATES: State[] = [
  { id: 'base', what: 'nothing open: the thread alone (as E1)', prep: async (ctx, s) => { await fresh(ctx, s); return s } },
  {
    id: 'codemirror', what: 'README.md open in the CodeMirror editor beside the thread, shown',
    prep: async (ctx, s) => { await fresh(ctx, s); await openFile(ctx, 'README.md', '.cm-editor'); return s }
  },
  {
    id: 'codemirror-closed', what: 'README.md closed again, then a reload (clean for the sizes)',
    prep: async (ctx, s) => { await onThread(ctx, s); await closeFile(ctx, 'README.md'); await fresh(ctx, s); return s }
  },
  ...[5000, 15000, 30000].map((size): State => ({
    id: 'pad-' + size / 1000 + 'k', what: `the code thread's transcript padded to about ${size.toLocaleString('en')} elements`,
    prep: async (ctx, s) => {
      await onThread(ctx, s)
      const got = await ctx.page.eval<number>(pad(s.codeThread.id, size))
      if (got < size) throw new Error(`could not pad to ${size} elements (got ${got})`)
      return s
    }
  })),
  {
    id: 'pad-out', what: 'the padding removed again (same document)',
    prep: async (ctx, s) => { await onThread(ctx, s); await ctx.page.eval(`document.querySelectorAll('[data-nav-pad]').forEach((e) => e.remove())`); await fresh(ctx, s); return s }
  },
  {
    id: 'monaco-shown', what: 'src/area12/part0/file12.ts open in Monaco beside the thread, shown on the code place',
    prep: async (ctx, s) => {
      await onThread(ctx, s)
      await openFile(ctx, 'file12.ts', '.monaco-editor')
      // The editor mounts after monacoReady registers the theme listener.
      await sleep(1500)
      return s
    }
  },
  {
    id: 'monaco-pad-5k', what: 'Monaco shown beside a document padded to 5,000 elements',
    prep: async (ctx, s, other) => {
      await STATES.find((state) => state.id === 'monaco-shown')!.prep(ctx, s, other)
      const got = await ctx.page.eval<number>(pad(s.codeThread.id, 5000))
      if (got < 5000) throw new Error(`could not pad Monaco to 5,000 elements (got ${got})`)
      return s
    }
  },
  {
    id: 'monaco-parked', what: "Monaco loaded and its editor open in the first thread's tab; the window shows the second thread's tab",
    prep: async (ctx, s, other) => {
      const o = await other()
      await onThread(ctx, s)
      await onThread(ctx, o)
      return o
    }
  },
  {
    id: 'monaco-closed', what: "Monaco loaded, its editor's tab closed again; the second thread shown",
    prep: async (ctx, s, other) => {
      const o = await other()
      await onThread(ctx, s)
      await closeFile(ctx, 'file12')
      await until(ctx, 'the editor gone', `!document.querySelector('.monaco-editor')`, 10_000).catch(() => undefined)
      // The place comes back on its newest thread: the second one, shown, with no editor anywhere.
      await onThread(ctx, o)
      return o
    }
  },
  {
    id: 'terminal', what: "a fresh document; the code workspace's terminal dock opened (Ctrl+J), then hidden (Hide dock): mounted, not shown",
    prep: async (ctx, s, other) => {
      s = await other()
      await fresh(ctx, s)
      await ctx.page.key('Control+j')
      await until(ctx, 'the terminal', `!!document.querySelector('[data-project-terminal-dock] .xterm')`, 30_000)
      await sleep(1500)
      const hide = await ctx.page.centre('[data-project-terminal-dock] button', 'Hide dock')
      if (hide) await ctx.page.click(hide)
      await sleep(500)
      return s
    }
  },
  { id: 'terminal-shown', what: 'the same terminal dock shown', prep: async (ctx, s, other) => { s = await other(); await onThread(ctx, s); await ctx.page.key('Control+j'); await sleep(1000); return s } }
]

export const NAV_HEAVY_ROW: Row = {
  id: 'nav-heavy',
  title: 'Seen code ↔ Work (Mail), his two themes, in a window made heavy one thing at a time',
  needs: { sandbox: true, fake: true },
  navigation: true,
  run: async (ctx) => {
    const base = await setUp(ctx)
    // A second thread of the code workspace, for an editor open on a parked tab: made only when that state comes,
    // since the code place comes back on its newest thread.
    let made: Setup | null = null
    const other = async (): Promise<Setup> => {
      if (made) return made
      const { id } = await ctx.pair.rpc<{ id: string }>(ctx.pair.box, 'session.create', { workspaceId: base.code.id, title: 'Nav other', provider: 'claude', permission: 'auto', threadType: 'chat' })
      await ctx.pair.rpc(ctx.pair.box, 'session.send', { sessionId: id, text: 'Say hi.' }, 60_000)
      await ctx.page.until('the other thread in the strip', 30_000, () => ctx.page.eval(`!!document.querySelector('[data-menu-id=${JSON.stringify(id)}] [role="tab"]')`))
      return (made = { ...base, codeThread: { id, title: 'Nav other' } })
    }
    await ctx.page.send('Page.enable')
    const { identifier } = await ctx.page.send('Page.addScriptToEvaluateOnNewDocument', { source: SCHEME_TAP }) as { identifier: string }
    try {
      await reload(ctx)
      return await runHeavy(ctx, base, other)
    } finally {
      await ctx.page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      await reload(ctx)
    }
  }
}

async function runHeavy(ctx: PerfCtx, base: Setup, other: () => Promise<Setup>): Promise<Sample[]> {
  const dir = outDir(ctx)
  const only = process.env.NAV_HEAVY_STATES?.split(',')
  const records: unknown[] = []
  const samples: Sample[] = []
  const save = (): void => writeFileSync(join(dir, 'nav-heavy.json'), JSON.stringify({ records }, null, 2) + '\n')
  const states = only ? STATES.filter((state) => only.includes(state.id)) : STATES
  for (const state of states) {
    let s: Setup
    try {
      s = await state.prep(ctx, base, other)
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause)
      console.log(`HEAVY ${state.id}: set-up failed: ${error}`)
      await ctx.page.shot(join(dir, `heavy-${state.id}.png`)).catch(() => undefined)
      records.push({ state: state.id, what: state.what, error })
      samples.push(...toSample({ nav: null, recalcs: null, error }, state.id, false))
      save()
      await ctx.page.dismissPopups().catch(() => undefined)
      continue
    }
    const elements = await count(ctx)
    for (const c of ['A-seen', 'B-seen'] as const) {
      const toWork = c === 'A-seen'
      for (let i = 0; i <= 5; i++) {
        const traced = i === 5
        let error: string | undefined
        try {
          await go(ctx, s, toWork ? 'mail' : 'code')
          await go(ctx, s, toWork ? 'code' : 'mail')
          if (toWork && state.id.includes('pad-') && state.id !== 'pad-out') {
            const size = Number(state.id.match(/pad-(\d+)k/)?.[1]) * 1000
            const got = await ctx.page.eval<number>(pad(s.codeThread.id, size))
            if (got < size) throw new Error(`could not restore ${size} elements (got ${got})`)
          }
          await sleep(2000)
        } catch (cause) {
          error = 'set-up: ' + (cause instanceof Error ? cause.message : String(cause))
        }
        const r = error ? { nav: null, recalcs: null, error } : await press(ctx, s, 'two', toWork ? 'mail' : 'code', traced, new Map())
        records.push({ state: state.id, what: state.what, elements, case: c, i, traced, ...r })
        samples.push(...toSample(r, `${state.id} ${c}`, traced))
        const n = r.nav
        const vt = n?.vt?.[0]
        console.log(`HEAVY ${state.id} (${elements} els) ${c} #${i}${traced ? ' (traced)' : ''}: first frame ${n?.firstFrame ?? '-'}, cb ${vt?.cb ?? '-'}→${vt?.cbEnd ?? '-'}, ready ${vt?.ready ?? '-'}, finished ${vt?.finished ?? '-'}, settled ${n?.settled ?? '-'}, scheme ${(n?.scheme ?? []).map((x) => x.name + ' ' + x.ms).join(', ')}${r.error ? ' ERROR ' + r.error : ''}`)
        save()
      }
    }
  }
  if (!only || only.includes('thread-pad-5k') || only.includes('pad-5k')) {
    try {
      await fresh(ctx, base)
      const second = await other()
      await onThread(ctx, second)
      const pane = `[data-session-drop=${JSON.stringify(second.codeThread.id)}]`
      for (let i = 0; i <= 5; i++) {
        await onThread(ctx, base)
        const elements = await ctx.page.eval<number>(pad(base.codeThread.id, 5000))
        if (elements < 5000) throw new Error(`could not pad the thread switch to 5,000 elements (got ${elements})`)
        const traced = i === 5
        const r = await pressNav(ctx, { frame: visible(pane), usable: paneReady(second.codeThread.id) },
          pressThread(ctx, second.codeThread), { traced, variant: 'two' })
        records.push({ state: 'thread-pad-5k', elements, i, traced, ...r })
        samples.push(...toSample(r, 'thread-pad-5k', traced))
        save()
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause)
      records.push({ state: 'thread-pad-5k', error })
      samples.push(...toSample({ nav: null, recalcs: null, error }, 'thread-pad-5k', false))
      save()
    }
  }
  await go(ctx, base, 'mail').catch(() => undefined)
  return samples
}
