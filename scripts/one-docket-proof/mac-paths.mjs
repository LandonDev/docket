import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { appOrigin } from './mac-storage.mjs'
import { stateDir } from './mac-copy.mjs'

function missing(dir) {
  return join(dir, stateDir, 'missing') + '/'
}

export function redirect(dir, path) {
  const prefix = missing(dir)
  if (path.startsWith(prefix) && /^[a-f0-9]{64}$/.test(path.slice(prefix.length))) return path
  return prefix + createHash('sha256').update(path).digest('hex')
}

export function mappedObject(dir, value) {
  return JSON.parse(
    JSON.stringify(value, (key, item) => {
      if (typeof item !== 'string' || !item) return item
      if (
        /^(?:path|cwd|root|projectRoot|worktreePath|checkoutPath|workspacePath|planPath|sourceCwd)$/i.test(
          key
        ) ||
        /^(?:\/Users\/|\/Volumes\/|~\/)/.test(item)
      )
        return redirect(dir, item)
      return item
    })
  )
}

// Local directories and per-document working copies. File rows also store
// relative names and remote identifiers, which must stay relative.
const extraPaths = {
  notes: ['source_cwd'],
  work_files_copies: ['copy', 'dir', 'path'],
  work_files_stays: ['copy', 'dir', 'path'],
  work_files_kept: ['path'],
  work_files_links: ['path'],
  work_files_bodies: ['path'],
  work_files_moves: ['from_path', 'to_path'],
  work_files_word: ['path'],
  work_sheets_files: ['path'],
  work_sheets_ops: ['path'],
  work_sheets_shared: ['path'],
  work_templates_index: ['path'],
  work_msforms: ['folder', 'workbook'],
  work_winvm_puts: ['folder'],
  work_money_inbox: ['file']
}

export function redirectPaths(db, dir) {
  if (lstatSync(missing(dir).slice(0, -1), { throwIfNoEntry: false }))
    throw Error('Scratch destination already exists')
  db.function('od_missing', (path) => redirect(dir, path))
  db.function('od_mirror', (value) => JSON.stringify(mappedObject(dir, JSON.parse(value))))
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(`UPDATE workspaces SET path=od_missing(path);
      UPDATE projects SET cwd=od_missing(cwd);
      UPDATE sessions SET cwd=od_missing(cwd) WHERE cwd IS NOT NULL;
      UPDATE sessions SET plan_path=od_missing(plan_path) WHERE plan_path IS NOT NULL;
      UPDATE launch_mirror_hosts SET workspaces=od_mirror(workspaces),projects=od_mirror(projects);
      UPDATE launch_mirror_sessions SET summary=od_mirror(summary);
      UPDATE workspaces SET work_settings=od_mirror(work_settings) WHERE work_settings IS NOT NULL;`)
    for (const [table, columns] of Object.entries(extraPaths)) {
      const fields = db.prepare('SELECT name FROM pragma_table_info(?)').all(table)
      for (const col of columns)
        if (fields.some((r) => r.name === col))
          db.exec(
            'UPDATE ' +
              table +
              ' SET ' +
              col +
              '=od_missing(' +
              col +
              ') WHERE ' +
              col +
              " LIKE '/%' OR " +
              col +
              " LIKE '~/%'"
          )
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export function verifyLists(dir, { workspaces, projects }, home = userInfo().homedir) {
  for (const [list, key] of [
    [workspaces, 'path'],
    [projects, 'cwd']
  ]) {
    if (!Array.isArray(list)) throw Error('Missing Mac list')
    for (const row of list) {
      const path = row[key]
      if (!path || redirect(dir, path) !== path) throw Error('Unexpected Mac checkout path')
      const text = JSON.stringify(row).replaceAll(dir + '/', '')
      if (text.includes(home + '/') || text.includes('~/')) throw Error('Home path in Mac list')
    }
  }
  return { workspaces: workspaces.length, projects: projects.length }
}

// The first CDP call after the boot and grant checks is read-only. Check
// the same local lists that the window sees, including in-memory changes.
export async function windowLists(debug, dir, serverPort) {
  const origin = '127.0.0.1:' + debug
  const pages = await fetch('http://' + origin + '/json/list', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  })
  const renderers = (await pages.json()).filter((p) => p.type === 'page')
  if (renderers.length !== 1 || renderers[0].url.split(/[?#]/, 1)[0] !== appOrigin + '/index.html')
    throw Error('Unexpected proof page')
  const page = renderers[0]
  const url = page?.webSocketDebuggerUrl
  if (!url?.startsWith('ws://' + origin + '/devtools/page/')) throw Error('Missing proof page')
  const socket = new WebSocket(url)
  try {
    const lists = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Mac list timeout')), 15000)
      const done = (fn, value) => {
        clearTimeout(timer)
        fn(value)
      }
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: {
              expression: `(async()=>{
          const host=window.__docket.registry.primary()
          if(!host?.connected) throw Error('Local host disconnected')
          return {port:await window.api.getServerPort(),workspaces:await host.request('workspace.list',{}),projects:await host.request('project.list',{})}
        })()`,
              awaitPromise: true,
              returnByValue: true
            }
          })
        )
      socket.onmessage = ({ data }) => {
        const frame = JSON.parse(data)
        if (frame.id === 1) done(resolve, frame.result?.result?.value)
      }
      socket.onerror = socket.onclose = () => done(reject, Error('Mac list connection failed'))
    })
    if (!lists) throw Error('Failed to read local Mac lists')
    if (serverPort !== undefined && lists.port !== serverPort)
      throw Error('Wrong scratch server port')
    return verifyLists(dir, lists)
  } finally {
    socket.close()
  }
}
