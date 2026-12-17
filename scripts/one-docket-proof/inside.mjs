import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { networkInterfaces } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { bridge, verify } from './bridge.mjs'
import { read, rpc, save } from './data.mjs'

const [mode, tree, rawPort] = process.argv.slice(2)
const port = Number(rawPort)
const dir = process.cwd()
const data = dir + '/data'
const copy = mode === 'copy'
if (Object.keys(networkInterfaces()).join() !== 'lo') throw Error('Expected private loopback')
if (!copy) await bridge(7677, dir + '/live.sock')
const app = spawn(
  'xvfb-run',
  [
    '-a',
    '-s',
    '-screen 0 1600x1100x24 -nolisten tcp',
    tree + '/node_modules/electron/dist/electron',
    '--no-sandbox',
    '--disable-gpu',
    tree
  ],
  {
    stdio: 'inherit',
    cwd: tree,
    env: {
      PATH: process.env.PATH,
      HOME: dir + '/home',
      LANG: 'C.UTF-8',
      TEMP_CODE_USER_DATA: data,
      TEMP_CODE_ALIAX_DATA_DIR: dir + '/aliax',
      TEMP_CODE_NO_PROVIDER_CLI: '1',
      TEMP_CODE_HEADLESS: copy ? '1' : '0',
      TEMP_CODE_REMOTE_PORT: copy ? rawPort : '0',
      ...(!copy && { TEMP_CODE_DEBUG_PORT: rawPort })
    }
  }
)
app.on('exit', (code) => process.exit(code || 1))

if (copy) {
  while (!existsSync(data + '/server.json')) await sleep(250)
  const status = rpc('remote.status', {}, data)
  const rows = rpc('workspace.list', {}, data)
  if (
    !status.running ||
    status.port !== port ||
    status.environmentId !== read(data + '/environment.json').id
  )
    throw Error('Copy listener or identity mismatch')
  await sleep(2000)
  const sockets = execFileSync('ss', ['-H', '-tuan'], { encoding: 'utf8' })
  const log = readFileSync(dir + '/app.log', 'utf8')
  const db = new DatabaseSync(data + '/docket.db', { readOnly: true })
  const { active } = db
    .prepare(
      `SELECT count(*) active FROM sessions WHERE status IN
    ('running','starting','watching','waiting','queued')`
    )
    .get()
  const { resumes } = db.prepare('SELECT count(*) resumes FROM resume_after_boot').get()
  db.close()
  verify({ active, resumes, log, sockets, port })
  console.log(
    'Copy verified before forwarding',
    { active, resumes, workspaces: rows.length },
    sockets
  )
  save(dir + '/isolation.json', {
    interfaces: ['lo'],
    sockets,
    active,
    resumes,
    workspaces: rows.length,
    environmentId: status.environmentId,
    logChecked: true
  })
}
await bridge(dir + '/in.sock', port)
