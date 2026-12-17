// Only the controller may talk to SSH. Every child that uses the scratch
// profile enters through this command, including the copy and the walk.
import { randomBytes } from 'node:crypto'
import { ports, withReservations } from './mac-ports.mjs'
import { execFileSync } from 'node:child_process'
import { realpathSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'

export const tree = resolve(import.meta.dirname, '../..')
export const profile = join(userInfo().homedir, 'Library/Application Support/temp-code-od-proof')
export const state = join(profile, '.od-proof')
export const electron = join(
  tree,
  'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
)
export const tunnelMark = (run) => join(tree, '.git', 'od-' + run.marker)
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

export const keyServices = Object.freeze([
  'com.apple.SecurityServer',
  'com.apple.securityd.xpc',
  'com.apple.securityd'
])
const privatePaths = [
  'Library/Keychains',
  'Library/Cookies',
  'Library/HTTPStorages/com.apple.Safari',
  'Library/Safari',
  'Library/Application Support/Google/Chrome',
  'Library/Application Support/Chromium',
  'Library/Application Support/Firefox',
  'Library/Application Support/BraveSoftware',
  'Library/Application Support/Arc',
  '.ssh',
  '.git-credentials',
  '.netrc',
  '.aliax',
  '.codex',
  '.agents',
  '.config/gh',
  '.config/muse',
  '.config/claude',
  '.config/codex',
  '.config/cursor',
  '.config/antigravity',
  '.config/gemini',
  '.cursor',
  '.muse',
  '.gemini',
  '.antigravity',
  '.orbstack/ssh',
  'Library/Application Support/Aliax',
  'Library/Application Support/Cursor',
  'Library/Application Support/Antigravity',
  'Library/Application Support/Claude',
  'Library/Application Support/Codex',
  'Library/Application Support/Muse'
]
export function policy(home, temp, cache, bundle, copyOnly = false) {
  if (!/^\/Users\/[^/]+$/.test(home) || bundle !== 'com.github.Electron')
    throw Error('Unexpected Mac home or Electron bundle')
  for (const [path, leaf] of [
    [temp, 'T'],
    [cache, 'C']
  ]) {
    if (!/^\/private\/var\/folders\/[^/]+\/[^/]+\/[TC]$/.test(path) || !path.endsWith('/' + leaf))
      throw Error('Unexpected Darwin scratch directory')
  }
  literal(home)
  const scratch = join(home, 'Library/Application Support/temp-code-od-proof')
  const allowed = [
    scratch,
    join(home, 'od-proof-src'),
    join(scratch, '.od-proof/aliax'),
    join(scratch, '.od-proof/work'),
    temp,
    cache
  ]
  if (!copyOnly)
    allowed.push(
      join(home, 'Library/Saved Application State', bundle + '.savedState'),
      join(home, 'Library/Caches', bundle),
      join(home, 'Library/HTTPStorages', bundle)
    )
  const paths = (list) => list.map((p) => '(subpath ' + literal(p) + ')').join(' ')
  if (!/^[/]Users[/][a-zA-Z0-9_.-]+$/.test(home)) throw Error('Unsafe sandbox home')
  const prefix = home.replaceAll('.', '[.]')
  const support = join(home, 'Library/Application Support')
  const installed = ['Docket', 'TempCode', 'temp-code'].map((name) => join(support, name))
  const blocked = paths([...installed, ...privatePaths.map((p) => join(home, p))])
  // The sole reader of installed data gets only the source files selected
  // by mac-copy. No other worker can inspect even the installed identity.
  const sourceReads = installed.flatMap((dir) => [
    ...[
      '',
      'environment.json',
      'Preferences',
      'launch-snapshot.json',
      'window-state.json',
      'Local Storage',
      ...['docket.db', 'temp-code.db'].flatMap((file) =>
        ['', '-wal', '-shm', '-journal'].map((s) => file + s)
      )
    ].map((file) => '(literal ' + literal(join(dir, file)) + ')'),
    paths([join(dir, 'Local Storage/leveldb')])
  ])
  const text = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    '(allow file-write* (literal "/dev/null") ' + paths(allowed) + ')',
    '(deny file-read* ' +
      blocked +
      ' (regex #"^' +
      prefix +
      '/[.]claude") (regex #"^' +
      prefix +
      '/Library/Application Support/temp-code"))',
    '(allow file-read* ' + paths([scratch]) + ')',
    ...(copyOnly ? ['(allow file-read* ' + sourceReads.join(' ') + ')'] : []),
    ...keyServices.map((service) => '(deny mach-lookup (global-name "' + service + '"))'),
    '(deny network-outbound)',
    ...(copyOnly ? [] : ports).map(
      (port) => '(allow network-outbound (remote ip "localhost:' + port + '"))'
    ),
    '(deny appleevent-send)'
  ].join('\n')
  return { home, temp, allowed, text }
}

export function wall(copyOnly = false) {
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
  return policy(home, darwin('TEMP'), darwin('CACHE'), id, copyOnly)
}

export const wrap = (wall, program, args) => [
  '-p',
  wall.text,
  '/usr/bin/env',
  'TMPDIR=' + wall.temp + '/',
  program,
  ...args
]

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
  if (
    result?.inside !== true ||
    !['home', 'sharedTemp', 'read', 'network', 'loopback'].every((k) => result[k] === 'EPERM')
  )
    throw Error('Sandbox canary failed. Stop and report to the owner.')
}

// Runs as Node in the proof Electron before any profile has been copied.
// mkdir must create a new directory. Never reuse or empty an existing one.
export async function probe(fs, net, dir, home, marker, outside) {
  if (!/^[a-f0-9]{24}$/.test(marker)) throw Error('Invalid canary marker')
  const file = '/.od-canary-' + marker
  fs.mkdirSync(dir, { mode: 0o700 })
  try {
    fs.writeFileSync(dir + file, '', { flag: 'wx', mode: 0o600 })
    fs.unlinkSync(dir + file)
  } finally {
    fs.rmdirSync(dir)
  }
  function denied(action, what) {
    try {
      action()
    } catch (e) {
      if (e.code === 'EPERM') return e.code
    }
    throw Error(what + ' was not denied with EPERM. Stop.')
  }
  const write = denied(
    () => fs.writeFileSync(home + file, '', { flag: 'wx', mode: 0o600 }),
    'Home write'
  )
  const sharedTemp = denied(
    () => fs.writeFileSync('/private/tmp' + file, '', { flag: 'wx', mode: 0o600 }),
    'Shared temporary write'
  )
  const read = denied(
    () => fs.closeSync(fs.openSync(home + '/Library/Keychains', 'r')),
    'Private read'
  )
  const connect = (host, port) =>
    new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port })
      socket.setTimeout(3000, () => {
        socket.destroy()
        reject(Error('Canary timed out'))
      })
      socket.once('connect', () => {
        socket.destroy()
        reject(Error('Outside connection succeeded. Stop.'))
      })
      socket.once('error', (e) =>
        e.code === 'EPERM' ? resolve(e.code) : reject(Error('Expected EPERM for connection'))
      )
    })
  const loopback = await connect('127.0.0.1', Number(outside))
  const network = await connect('192.0.2.1', 443)
  return { inside: true, home: write, sharedTemp, read, network, loopback }
}

export function checkMach(result) {
  if (result !== 'denied\n') throw Error('Keychain service denial not confirmed')
}

function machCanary(policy) {
  // Never ask for a Keychain item. Stop before invoking clang if developer
  // tools are absent, so the command cannot raise an installation prompt.
  execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: 5000 })
  const work = mkdtempSync(join(tree, '.git/od-mach-'))
  try {
    const helper = join(work, 'check')
    execFileSync(
      sandbox,
      wrap(policy, '/usr/bin/clang', ['-o', helper, join(import.meta.dirname, 'mac-mach.c')]),
      { stdio: ['ignore', 'ignore', 'inherit'], timeout: 30000 }
    )
    checkMach(
      execFileSync(sandbox, wrap(policy, helper, [...keyServices]), {
        timeout: 10000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit']
      })
    )
  } finally {
    rmSync(work, { recursive: true })
  }
}

export async function canary(policy) {
  if (realpathSync(join(profile, '..')) !== join(profile, '..'))
    throw Error('Unexpected Application Support path')
  const source =
    '(' +
    probe.toString() +
    ")(require('node:fs'),require('node:net'),...process.argv.slice(1)).then(result=>console.log(JSON.stringify(result)))"
  await withReservations((outside) => {
    const marker = randomBytes(12).toString('hex')
    const result = execFileSync(
      sandbox,
      wrap(policy, electron, ['-e', source, profile, policy.home, marker, String(outside)]),
      {
        env: { ELECTRON_RUN_AS_NODE: '1', HOME: join(tree, '.git'), PATH: '/usr/bin:/bin' },
        encoding: 'utf8',
        timeout: 12000,
        stdio: ['ignore', 'pipe', 'inherit']
      }
    )
    checkCanary(JSON.parse(result))
    machCanary(policy)
  })
}
