import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { networkInterfaces } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { install, control } from './drive.mjs'
import { jobFolder, join, mintOwnerKey, vault } from './pair.mjs'
import { bridge, verify } from './bridge.mjs'
import { read, rpc, save, verifyBoot } from './data.mjs'

const [mode, tree, rawPort] = process.argv.slice(2)
const port = Number(rawPort)
const dir = process.cwd()
const data = dir + '/data'
const copy = mode !== 'window'
const paired = mode === 'pair'
if (Object.keys(networkInterfaces()).join() !== 'lo') throw Error('Expected private loopback')
if (!copy) await bridge(7677, dir + '/live.sock')
function launch(base, role) {
  const command =
    role === 'box'
      ? ['xvfb-run']
      : [
          'unshare',
          '--mount',
          '--propagation',
          'private',
          '/bin/bash',
          '-ec',
          'mount -t tmpfs tmpfs /srv/agents/work/Work; mount -t tmpfs tmpfs "$1"; shift; exec xvfb-run "$@"',
          'peer',
          dir + '/work/Work'
        ]
  const app = spawn(
    command[0],
    [
      ...command.slice(1),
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
        PATH: paired ? '/usr/local/bin:' + process.env.PATH : process.env.PATH,
        HOME: base + '/home',
        LANG: 'C.UTF-8',
        TEMP_CODE_USER_DATA: base + '/data',
        // This instance's owner key, for the kit's own sockets alone (pair.mjs `client`).
        TEMP_CODE_OWNER_KEY: mintOwnerKey(base),
        TEMP_CODE_ALIAX_DATA_DIR: base + '/aliax',
        TEMP_CODE_NO_PROVIDER_CLI: '1',
        TEMP_CODE_HEADLESS: copy ? '1' : '0',
        TEMP_CODE_REMOTE_PORT: role === 'box' && copy ? rawPort : '0',
        TEMP_CODE_WARM_HARNESS: '0',
        ...(paired && {
          TEMP_CODE_WORK_ROOT: base + '/work',
          TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9',
          TEMP_CODE_CLAIM_SHIM: '0',
          TEMP_CODE_GATEWAY_ROLE: 'owner',
          AGENT_CLI_CREDENTIAL_STORE: 'file',
          SHELL: '/bin/bash',
          WINVM_DIR: base + '/no-vm'
        }),
        ...(role === 'giver' && { TEMP_CODE_BUILD_PLATFORM: 'darwin' }),
        ...(!copy && { TEMP_CODE_DEBUG_PORT: rawPort, TEMP_CODE_ONE_DOCKET_PROOF: '1' })
      }
    }
  )
  let closing = false
  app.on('exit', (code) => {
    if (!closing) process.exit(code || 1)
  })
  return () => {
    const { pid } = read(base + '/data/server.json')
    if (
      role !== 'giver' ||
      !Number.isSafeInteger(pid) ||
      pid <= 1 ||
      !readFileSync('/proc/' + pid + '/environ', 'utf8')
        .split('\0')
        .includes('TEMP_CODE_USER_DATA=' + base + '/data')
    )
      throw Error('Wrong setup PID')
    closing = true
    process.kill(pid, 'SIGTERM')
  }
}
if (paired) {
  vault(dir)
  install(dir)
}
launch(dir, 'box')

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
  const pending = verifyBoot(db, rpc('remote.environments.list', {}, data))
  const resumes = pending.resume_after_boot
  db.close()
  verify({ active, resumes, log, sockets, port })
  console.log(
    'Copy verified before forwarding',
    { active, resumes, workspaces: rows.length },
    sockets
  )
  if (paired)
    for (const job of rows.filter((w) => w.kind === 'work'))
      mkdirSync(dir + '/work/Work/' + jobFolder(job.path), { recursive: true })
  const peer = paired ? await join(dir, port, launch) : undefined
  let pairedSockets
  if (peer) {
    pairedSockets = execFileSync('ss', ['-H', '-tuan'], { encoding: 'utf8' })
    verify({ active, resumes, log, sockets: pairedSockets, port })
    await control(dir, peer)
  }
  save(dir + '/isolation.json', {
    peer,
    pairedSockets,
    pending,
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
