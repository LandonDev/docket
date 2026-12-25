import { describe, expect, it } from 'vitest'
import type { ClientRequest } from '@shared/contract'
import type { Capability, Principal } from '@shared/capabilities'
import { WORK_SOURCE_VERBS, workSourceAsks } from '../../../../scripts/lib/workSourceAsks'
import { fenceCaller, type CallerFence } from './callerFence'
import { ELSEWHERE_METHODS, FenceError, GUEST_METHODS, SOURCE_DEPTH_MAX } from './fence'

/**
 * His own desktop's window is never refused by the path fence for a Work verb (docs/agents/remote-access.md "His own
 * desktop's Work verbs"). The walk below finds every Work request whose params can carry a file (a `CanvasSource`,
 * a Files ref, a form's folder: any object with `at: 'file'` and a `path`, or a Microsoft file's `ref.kind: 'path'`),
 * so a verb added tomorrow is held to it without a list kept by hand.
 */
const BOX = 'env_BoxBoxBoxBoxBoxBoxBoxB'
const MAC = 'env_MacMacMacMacMacMacMacM'
const DATA = '/srv/agents/docket-data'
const box: CallerFence = {
  roots: ['/srv/work'],
  attachmentRoots: [],
  denied: [`${DATA}/computer/history`],
  self: BOX,
  secret: (real) => real.startsWith(`${DATA}/`) || /(^|\/)(id_ed25519|\.env)$/.test(real),
  projectCwd: () => undefined
}
const key = (caps: Capability[], audience: 'client' | 'mcp' = 'client'): Principal => ({ kind: 'remote', keyId: 'k', name: 'K', audience, caps })
const DESKTOP = key(['read', 'operate', 'approve', 'admin'])
const VM = 'C:\\Users\\tcuser\\Purdue University\\RecWell - Documents\\Team RecWell\\Budget.xlsx'
const FAR = '/Users/l/Library/CloudStorage/OneDrive-purdue.edu-RecWell/Budget.xlsx'

const ask = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as unknown as ClientRequest
const refusal = (req: ClientRequest, principal: Principal): string | null => {
  try {
    fenceCaller(req, principal, box)
    return null
  } catch (err) {
    if (!(err instanceof FenceError)) throw err
    return err.message
  }
}

describe("his own desktop's window and the path fence, by the contract", () => {
  it('finds the Work verbs that carry a file: Files, Teams files, the canvas and forms among them', () => {
    const methods = WORK_SOURCE_VERBS.map((w) => w.method)
    for (const m of ['work.files.open', 'work.files.move', 'work.office.filesCopy', 'work.canvas.open', 'work.msforms.make', 'work.msforms.move', 'work.msforms.movePlan']) expect(methods, m).toContain(m)
    expect(methods.length).toBeGreaterThan(40)
  })

  it('never refuses his desktop a Work verb as outside the roots: a Windows VM path, another host\'s file, this host\'s outside the roots', () => {
    const refused = [...workSourceAsks(VM, BOX), ...workSourceAsks(FAR, MAC), ...workSourceAsks('/srv/home/agents/Downloads/Budget.xlsx', BOX), ...workSourceAsks('/tmp/Budget.xlsx', '')]
      .map(({ method, req }) => ({ method, why: refusal(req, DESKTOP) }))
      .filter((r) => r.why !== null)
    expect(refused).toEqual([])
  })

  it('still refuses his desktop a key, a sign-in, the app\'s data and the computer history, in every Work verb and wherever the source says it is', () => {
    for (const path of [`${DATA}/app.db`, '/srv/home/agents/.ssh/id_ed25519', `${DATA}/computer/history/s1/1.png`]) {
      const missed = [...workSourceAsks(path, BOX), ...workSourceAsks(path, MAC)].filter(({ req }) => refusal(req, DESKTOP) === null).map(({ method }) => method)
      expect(missed, path).toEqual([])
    }
  })

  it("refuses his desktop a path of this host that is not whole and plain: a `..` a link could turn elsewhere, a relative name, a VM drive spelled with /", () => {
    const open = (path: string) => ask('work.canvas.open', { sessionId: 's', kind: 'pdf', title: 'A', source: { at: 'file', host: BOX, path } })
    for (const path of ['/tmp/link/../.ssh/id', '/srv/work/../etc/x.pdf', 'Budget.pdf', 'C:/Users/tcuser/Budget.pdf'])
      expect(refusal(open(path), DESKTOP), path).toMatch(/outside app-managed roots/)
    expect(refusal(open('/tmp/Budget.pdf'), DESKTOP)).toBeNull()
    expect(refusal(open('~/Budget.pdf'), DESKTOP)).toBeNull()
  })

  it('reads his Work request at any depth, and still finds a key at the bottom', () => {
    const deep = (path: string): unknown => Array.from({ length: SOURCE_DEPTH_MAX * 100 }).reduce<unknown>((inner) => ({ v: inner }), { at: 'file', host: BOX, path })
    expect(refusal(ask('work.sheets.edit', { workspaceId: 'w', edit: deep('/tmp/a.xlsx') }), DESKTOP)).toBeNull()
    expect(refusal(ask('work.sheets.edit', { workspaceId: 'w', edit: deep(`${DATA}/app.db`) }), DESKTOP)).toMatch(/names a key or sign-in/)
    // a lesser key keeps the limit: a request deeper than it reads is refused whole
    expect(refusal(ask('work.sheets.edit', { workspaceId: 'w', edit: deep('/srv/work/a.xlsx') }), key(['read', 'operate']))).toMatch(/outside app-managed roots/)
  })

  it('gives no other caller one path more: a read, operate, approve, mcp, device or pending key keeps the lists of 2026-12-04', () => {
    // Today's lists, word for word: a change to them is a rule change, made here on purpose.
    expect(GUEST_METHODS.source).toBe(
      '^work\\.office\\.files(List|Fetch|Read|Open|Copy|Threads)$|^work\\.office\\.live\\.address$|^work\\.msforms\\.(make|move|movePlan)$|^work\\.files\\.(list|stat|fetch|open|export|toThread|threads|tabOpen|tabSet|star|seen|make|rename|move|trash|saveAsWord|saveAs)$'
    )
    expect(ELSEWHERE_METHODS.source).toBe(
      '^work\\.office\\.files(Copy|Threads)$|^work\\.office\\.live\\.address$|^work\\.msforms\\.(make|move|movePlan)$|^work\\.files\\.(threads|open|export|toThread|tabOpen|tabSet|star|seen|saveAsWord|saveAs|across|copiesMoved|trash|rename|move|carry|carryRead|carryPut|carryDrop|carryTake|carryDirs|carryPrune)$'
    )
    const lesser = [
      key([]),
      key(['read', 'operate']),
      key(['read', 'operate', 'approve']),
      key(['read', 'operate'], 'mcp'),
      key(['read', 'operate', 'approve', 'admin', 'device']),
      key(['read', 'operate', 'approve', 'admin', 'pending']),
      key(['read', 'operate', 'admin'], 'mcp')
    ]
    for (const principal of lesser) {
      const wrong: string[] = []
      for (const { method, req } of workSourceAsks(VM, BOX)) if ((refusal(req, principal) === null) !== GUEST_METHODS.test(method)) wrong.push(`vm ${method}`)
      for (const { method, req } of workSourceAsks(FAR, MAC)) if ((refusal(req, principal) === null) !== ELSEWHERE_METHODS.test(method)) wrong.push(`far ${method}`)
      for (const { method, req } of workSourceAsks('/srv/home/agents/Downloads/Budget.xlsx', BOX)) if (refusal(req, principal) === null) wrong.push(`here ${method}`)
      expect(wrong, JSON.stringify(principal)).toEqual([])
    }
  })
})
