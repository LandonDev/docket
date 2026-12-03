/**
 * The live proofs of Microsoft Forms in Work, P1 (a form made, collected, answered once, its workbook made) and P2
 * (answers timed from submit to Work's Responses, a renamed question, the tell, a routine's task), as the plan
 * `.temp-code/plan-0OohUT4FyDgY.md` asks them, by the trial's method (.temp-code/plans/ms-forms/trial.md "How it was
 * run"):
 *
 *   bun --preload ./scripts/lib/electron-stub.ts scripts/proof-msforms.ts <dir> [port]
 *
 * through `.temp-code/bin/heavy`, as a tracked background command. `<dir>` is a 0700 folder holding a copy of the
 * box's Work browser profile at `work-browser/box/profile` (Local State and Default, caches left out) and a link to
 * the host's `work-tools`, so the box browser runs headed on its own display as on the host. The live profile and the
 * host's database are only read.
 *
 * It boots the box browser as the host wires it (`wireBoxBrowser`), the Work frame with the outbox and msforms
 * pillars on a database of its own (the VM's cached RecWell library record copied in, so `librariesFor` reaches the
 * library), and the real carrier (`wireMsCarrier`: `opsCarrier` over `formsComputerOn` on carrier sessions). Then it
 * answers on 127.0.0.1:<port> (9381) until `/quit`: each stage is one POST, so a stage that meets a page Forms has
 * since changed stops there, says what it saw, and can be run again once the carrier is fixed.
 *
 *   /work {method, params, thread?}     a wire call: his own (owner), or a thread's (`thread`: a model caller)
 *   /tool {name, args}                 an msform_* tool as the proof's Work thread calls it
 *   /svc {method, params}              the box browser's service on a carrier session (state.get, action.batch, …)
 *   /threadOpen {url}                  a thread's box_browser_open of an address (a non-carrier session)
 *   /shot {window, file}               a picture of a carrier window, saved to `file`
 *   /fetch {window, url, method?, headers?, bytes?}   a request from inside a page, as the page makes it
 *   /write {formId, changes}           his accepted change run through the carrier's `write`
 *   /poll {at}                         one tick of the answers poller at time `at`
 *   /tasks {formId, fromId, toId}      the routine's job "File a task for each answer", LifeOS stood in
 *   /isWorkbook {libraryId, path}      whether msforms names that file its workbook
 *   /copyRow {workspaceId, formId, patch?}   a deployed DUMMY's row into the rig's database, by its whole id alone
 *                                       (scripts/lib/msformsRows.ts: a real form's row is never copied)
 *   /state                              the tells, pushes and log lines so far, and the form rows
 *   /quit                               stops the browser and the frame
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pollAnswers } from '../src/main/server/work/msforms/answers/read'
import { writeChanges } from '../src/main/server/work/msforms/forms'
import { fileAnswerTasks } from '../src/main/server/work/msforms/routine'
import { MsformsStore } from '../src/main/server/work/msforms/store'
import { isFormsWorkbook } from '../src/main/server/work/msforms/workbook'
import { bootRig, LIVE_DATA } from './lib/msformsRig'
import { copyDummyRow } from './lib/msformsRows'

const dir = process.argv[2]
const port = Number(process.argv[3] ?? 9381)
if (!dir) throw new Error('usage: proof-msforms.ts <dir> [port]')
// the rig (scripts/lib/msformsRig.ts): the box browser on the profile copy in `dir`, the frame, the real carrier
// TC_PROOF_HOST: the box's own environment id, so the library ids are the box's (`<host>~<hash>`)
const rig = await bootRig(dir, { host: process.env.TC_PROOF_HOST, workspaceId: process.env.TC_PROOF_WORKSPACE })
/** The browser's memory both ways: each process's VmRSS summed (the deployed cap's count) and each one's Pss summed. */
const memOf = (): { rssMb: number; pssMb: number; procs: number } => {
  const root = (rig.host.browser as unknown as { child?: { pid?: number } | null }).child?.pid
  if (!root) return { rssMb: 0, pssMb: 0, procs: 0 }
  const kids = (pid: number): number[] => {
    try {
      return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number)
    } catch {
      return []
    }
  }
  const all: number[] = []
  for (let q = [root]; q.length; ) {
    const p = q.shift()!
    all.push(p)
    q.push(...kids(p))
  }
  let rss = 0
  let pss = 0
  for (const p of all) {
    try {
      rss += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] ?? 0)
      pss += Number(/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'))?.[1] ?? 0)
    } catch {}
  }
  return { rssMb: Math.round(rss / 1024), pssMb: Math.round(pss / 1024), procs: all.length }
}
// TC_PROOF_COUNT=rss: the cap counts as the deployed host's did before the Pss fix, each process's VmRSS summed
if (process.env.TC_PROOF_COUNT === 'rss') (rig.host.browser as unknown as { opts: { rssMb?: () => number } }).opts.rssMb = () => memOf().rssMb
// a sample every 2 s into the log while a page is open, the peak kept
let peak = { rssMb: 0, pssMb: 0 }
setInterval(() => {
  const m = memOf()
  if (!m.procs) return
  if (m.rssMb > peak.rssMb) peak = { ...peak, rssMb: m.rssMb }
  if (m.pssMb > peak.pssMb) peak = { ...peak, pssMb: m.pssMb }
  if (process.env.TC_PROOF_MEM_LOG) console.log(`${new Date().toISOString()} mem rss ${m.rssMb} MB pss ${m.pssMb} MB (${m.procs} procs)`)
}, 2_000).unref()
const { db, host, work, logs, pushes, call, looks } = rig
const WORKSPACE = rig.workspaceId
const log = (line: string): void => console.log(line)

const routes: Record<string, (body: Record<string, unknown>) => Promise<unknown>> = {
  /** stops the box browser, so the next call starts it cold */
  stopBrowser: async () => (await host.browser.stop(), { stopped: true }),
  mem: async (b) => {
    const out = { now: memOf(), peak }
    if (b.reset) peak = { rssMb: 0, pssMb: 0 }
    return out
  },
  /** A read in a page by its address, through DevTools: for the proof's own looks (a page's message, a list). */
  eval: async (b) => {
    const port = Number(readFileSync(join(dir, 'work-browser/box/profile/DevToolsActivePort'), 'utf8').split('\n')[0])
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]
    if (b.list) return list.filter((t) => t.type === 'page').map((t) => t.url)
    const target = list.filter((t) => t.type === 'page' && t.url.includes(String(b.match))).at(-1)
    if (!target) throw new Error('no page with that address')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
    const out = await new Promise<unknown>((res) => {
      ws.onmessage = (m) => {
        const d = JSON.parse(String(m.data)) as { id?: number; result?: { result?: { value?: unknown }; exceptionDetails?: unknown } }
        if (d.id === 1) res(d.result?.exceptionDetails ?? d.result?.result?.value)
      }
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: String(b.expression), returnByValue: true, awaitPromise: true } }))
    })
    ws.close()
    return out
  },
  work: async (b) => {
    const t0 = Date.now()
    try {
      return await call(String(b.method), b.params ?? {}, b.thread as string | undefined)
    } finally {
      log(`${new Date().toISOString()} work ${String(b.method)} ${Date.now() - t0} ms`)
    }
  },
  /** one msform_* tool as the proof's Work thread calls it (a model caller of the rig's job) */
  tool: async (b) => {
    const t0 = Date.now()
    try {
      return await rig.tool(String(b.name), b.args ?? {})
    } finally {
      log(`${new Date().toISOString()} tool ${String(b.name)} ${Date.now() - t0} ms`)
    }
  },
  svc: async (b) => host.service.request(String(b.method) as never, { ...(b.params as object), session: looks } as never, { timeoutMs: 120_000 } as never),
  threadOpen: async (b) => host.sessions.run({ threadId: 't-proof-thread', permission: () => 'auto', approve: async () => true }, 'computer_apps', { launch: 'Chromium', open: [String(b.url)] }),
  shot: async (b) => {
    // The proof's own pictures, straight from Chromium's DevTools by the page's address: the carrier's sessions take
    // none (review 21). `region` [x0, y0, x1, y1] in the page's pixels crops out what must not be kept.
    const port = Number(readFileSync(join(dir, 'work-browser/box/profile/DevToolsActivePort'), 'utf8').split('\n')[0])
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]
    const target = list.filter((t) => t.type === 'page' && t.url.includes(String(b.match))).at(-1)
    if (!target) throw new Error('no page with that address')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
    const r = b.region as number[] | undefined
    const clip = r ? { x: r[0], y: r[1], width: r[2]! - r[0]!, height: r[3]! - r[1]!, scale: 1 } : undefined
    const data = await new Promise<string>((res, rej) => {
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { id?: number; result?: { data: string }; error?: { message: string } }
        if (msg.id === 1) (msg.result ? res(msg.result.data) : rej(new Error(msg.error?.message)))
      }
      ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png', ...(clip ? { clip } : {}) } }))
    })
    ws.close()
    writeFileSync(String(b.file), Buffer.from(data, 'base64'))
    return { file: b.file }
  },
  fetch: async (b) => {
    const { carrierComputer } = await import('../src/main/server/work/browser/box')
    const c = carrierComputer()!
    try {
      const got = await c.fetch(Number(b.window), String(b.url), { ...(b.method ? { method: b.method as 'GET' | 'POST' } : {}), ...(b.headers ? { headers: b.headers as Record<string, string> } : {}), ...(b.bytes ? { bytes: true } : {}) })
      return { status: got.status, json: got.json, bytes: got.bytes ? got.bytes.length : undefined }
    } finally {
      await c.end()
    }
  },
  write: async (b) => {
    const row = new MsformsStore(db).get(WORKSPACE, String(b.formId))
    if (!row) throw new Error('no such form row')
    const after = await writeChanges(work.ctx, row, b.changes as never, 'owner', 'owner')
    return { rev: after.rev, questions: after.questions }
  },
  carrier: async (b) => {
    // One carrier operation on a form the proof made, his own grant: what a stage needs to see a step's real failure.
    const { msCarrier, readPayload } = await import('../src/main/server/work/msforms/carrier/types')
    const { authFor } = await import('../src/main/server/work/msforms/forms')
    const row = new MsformsStore(db).get(WORKSPACE, String(b.formId))
    if (!row) throw new Error('no such form row')
    const c = msCarrier()!
    try {
      if (b.op === 'read') return await c.read(authFor(work.ctx, row, 'read', 'owner', readPayload(row.formId)), row.formId)
      if (b.op === 'sync') {
        // the page as it stands into the row, as any fresh read of the carrier's would (forms.ts storeRead)
        const { storeRead } = await import('../src/main/server/work/msforms/forms')
        const read = await c.read(authFor(work.ctx, row, 'read', 'owner', readPayload(row.formId)), row.formId)
        const after = storeRead(work.ctx, row, read, { by: 'page' })
        return { rev: after.rev, title: after.title, questions: after.questions, settings: after.settings }
      }
      if (b.op === 'settings') return await c.settings(authFor(work.ctx, row, 'settings', 'owner', b.patch), row.formId, b.patch as never)
      throw new Error('op: read or settings')
    } catch (err) {
      return { failed: err instanceof Error ? `${err.constructor.name}: ${err.message}` : String(err), cause: (err as { cause?: unknown }).cause instanceof Error ? String((err as { cause: Error }).cause.message) : undefined }
    }
  },
  poll: async (b) => {
    const started = Date.now()
    await pollAnswers(work.ctx, Number(b.at ?? Date.now()))
    return { ms: Date.now() - started }
  },
  tasks: async (b) => {
    const made: unknown[] = []
    // LifeOS stood in: no test session of his LifeOS exists on the box, so the task's write is recorded, not made.
    const lifeos = { connected: () => true, owner: () => ({ mutation: async (name: string, args: unknown) => (made.push({ name, args }), `task-${made.length}`) }) }
    const out = await fileAnswerTasks({ ...work.ctx, lifeos } as never, { workspaceId: WORKSPACE, trigger: { on: 'file', source: { at: 'msform', workspaceId: WORKSPACE, formId: String(b.formId) }, by: 'someone-else' }, range: { formId: String(b.formId), fromId: Number(b.fromId), toId: Number(b.toId) } } as never)
    return { out, made }
  },
  copyRow: async (b) => {
    const row = copyDummyRow(`${LIVE_DATA}/docket.db`, db, { workspaceId: String(b.workspaceId), formId: String(b.formId), rigWorkspace: WORKSPACE, patch: (b.patch as Record<string, unknown>) ?? {} })
    return { copied: row.form_id, title: row.title }
  },
  isWorkbook: async (b) => ({ named: isFormsWorkbook(work.ctx, { libraryId: String(b.libraryId), path: String(b.path) } as never) }),
  state: async () => ({
    tells: db.prepare("SELECT key, kind, title, open FROM work_digest_tells WHERE kind LIKE 'msforms.%'").all(),
    pushes: pushes.length,
    logs,
    forms: new MsformsStore(db).list(WORKSPACE)
  }),
  quit: async () => {
    setTimeout(() => {
      work.close()
      host.browser.stop()
      setTimeout(() => process.exit(0), 3_000)
    }, 100)
    return { quitting: true }
  }
}

Bun.serve({
  hostname: '127.0.0.1',
  port,
  idleTimeout: 255,
  async fetch(req) {
    const name = new URL(req.url).pathname.slice(1)
    const route = routes[name]
    if (!route) return new Response('no such route', { status: 404 })
    try {
      const body = req.method === 'POST' ? ((await req.json()) as Record<string, unknown>) : {}
      return Response.json(await route(body))
    } catch (err) {
      return Response.json({ error: err instanceof Error ? err.message : String(err), kind: err instanceof Error ? err.constructor.name : typeof err }, { status: 500 })
    }
  }
})
log(`proof bridge on 127.0.0.1:${port}, data in ${dir}`)
