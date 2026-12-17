// Only the controller may talk to SSH. Every child that uses the scratch
// profile enters through this command, including the copy and the walk.
import { execFileSync } from 'node:child_process'
import { realpathSync, readFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'

export const tree = resolve(import.meta.dirname, '../..')
export const profile = join(userInfo().homedir, 'Library/Application Support/temp-code-od-proof')
export const state = join(profile, '.od-proof')
export const electron = join(
  tree,
  'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
)
export const sandbox = '/usr/bin/sandbox-exec'

function literal(path) {
  if (
    !path.startsWith('/') ||
    path === '/' ||
    path !== resolve(path) ||
    /[\x00-\x1f"\\]/.test(path)
  )
    throw Error('Unsafe sandbox path')
  return JSON.stringify(path)
}

export function policy(home, temp, cache, bundle) {
  if (!/^\/Users\/[^/]+$/.test(home) || bundle !== 'com.github.Electron')
    throw Error('Unexpected Mac home or Electron bundle')
  for (const [path, leaf] of [
    [temp, 'T'],
    [cache, 'C']
  ]) {
    if (!/^\/private\/var\/folders\/[^/]+\/[^/]+\/[TC]$/.test(path) || !path.endsWith('/' + leaf))
      throw Error('Unexpected Darwin scratch directory')
  }
  const scratch = join(home, 'Library/Application Support/temp-code-od-proof')
  const allowed = [
    scratch,
    join(home, 'od-proof-src'),
    join(scratch, '.od-proof/aliax'),
    join(scratch, '.od-proof/work'),
    '/dev',
    temp,
    cache,
    join(home, 'Library/Saved Application State', bundle + '.savedState'),
    join(home, 'Library/Caches', bundle),
    join(home, 'Library/HTTPStorages', bundle)
  ]
  const paths = (list) => list.map((p) => '(subpath ' + literal(p) + ')').join(' ')
  const text = [
    '(version 1)',
    '(allow default)',
    '(deny file-write* ' + paths([home, '/Volumes', '/Applications']) + ')',
    '(allow file-write* ' + paths(allowed) + ')',
    '(deny network-outbound)',
    '(allow network-outbound (remote ip "localhost:*"))',
    '(deny appleevent-send)'
  ].join('\n')
  return { home, allowed, text }
}

export function wall() {
  const home = userInfo().homedir
  if (
    process.platform !== 'darwin' ||
    tree !== join(home, 'od-proof-src') ||
    realpathSync(tree) !== tree ||
    realpathSync(home) !== home ||
    realpathSync(electron) !== electron
  )
    throw Error('Use the private Mac proof build')
  const darwin = (key) =>
    realpathSync(
      execFileSync('/usr/bin/getconf', ['DARWIN_USER_' + key + '_DIR'], { encoding: 'utf8' }).trim()
    )
  const id = execFileSync(
    '/usr/bin/plutil',
    ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(electron, '../../Info.plist')],
    { encoding: 'utf8' }
  ).trim()
  return policy(home, darwin('TEMP'), darwin('CACHE'), id)
}

export const wrap = (wall, program, args) => ['-p', wall.text, program, ...args]

export function inside(wall, program, args, input = {}, timeout = 125000) {
  const output = execFileSync(sandbox, wrap(wall, program, args), {
    cwd: tree,
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'inherit']
  })
  return JSON.parse(output)
}

export const payload = () => JSON.parse(readFileSync(0, 'utf8'))

export function checkCanary(result) {
  if (result?.inside !== true || result.home !== 'EPERM' || result.network !== 'EPERM')
    throw Error('Sandbox canary failed. Stop and report to the owner.')
}

// Self-contained so the exact Electron binary can execute it as Node.
// TEST-NET-1 has no real destination. A timeout is a failure, never a pass.
export async function probe(fs, net, dir, home, marker) {
  if (!/^[a-f0-9]{24}$/.test(marker)) throw Error('Invalid canary marker')
  const file = '/.od-canary-' + marker
  fs.writeFileSync(dir + file, '', { flag: 'wx', mode: 0o600 })
  fs.unlinkSync(dir + file)
  let refusal
  try {
    fs.writeFileSync(home + file, '', { flag: 'wx', mode: 0o600 })
  } catch (e) {
    refusal = e.code
  }
  if (refusal !== 'EPERM') throw Error('Home write was not denied with EPERM. Stop.')
  const network = await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '192.0.2.1', port: 443 })
    socket.setTimeout(3000, () => {
      socket.destroy()
      reject(Error('Canary timed out'))
    })
    socket.once('connect', () => {
      socket.destroy()
      reject(Error('Outside connection succeeded. Stop.'))
    })
    socket.once('error', (e) => resolve(e.code))
  })
  return { inside: true, home: refusal, network }
}

export function canary(wall, marker) {
  const source =
    '(' +
    probe.toString() +
    ")(require('node:fs'),require('node:net'),...process.argv.slice(1)).then(result=>console.log(JSON.stringify(result)))"
  const result = execFileSync(
    sandbox,
    wrap(wall, electron, ['-e', source, profile, wall.home, marker]),
    {
      env: { ELECTRON_RUN_AS_NODE: '1', HOME: join(state, 'home'), PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'inherit']
    }
  )
  checkCanary(JSON.parse(result))
}
