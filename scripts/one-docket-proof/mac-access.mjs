#!/usr/bin/env node
// Standalone so an agent can bootstrap the reviewed checkout without using
// the installed profile, a Mac checkout or a Git credential helper.
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(import.meta.url)
export const ssh = '/usr/bin/ssh'
export const base = '/srv/agents/home/.one-docket-proof'
const repo = '/srv/agents/work/temp-code'
export const agentEnv = 'env PATH=/srv/agents/home/.bun/bin:/usr/bin:/bin'
const agents = 'sudo -n -u agents -H ' + agentEnv
// sudo -H changes HOME but leaves the SSH login directory in place. Bun
// must be able to read its cwd even for a module supplied on stdin.
export const kitCommand = 'env -C ' + repo + ' bun --no-env-file -'
const boxIp = '104.194.11.2'
const common = [
  '-T',
  '-o',
  'ForwardAgent=no',
  '-o',
  'RemoteCommand=none',
  '-o',
  'BatchMode=yes',
  '-o',
  'IdentitiesOnly=yes',
  '-o',
  'UseKeychain=no',
  '-o',
  'AddKeysToAgent=no',
  '-o',
  'StrictHostKeyChecking=yes',
  '-o',
  'UpdateHostKeys=no',
  '-o',
  'PermitLocalCommand=no',
  '-o',
  'ConnectTimeout=10',
  '-o',
  'ConnectionAttempts=1',
  '-o',
  'ServerAliveInterval=10',
  '-o',
  'ServerAliveCountMax=2'
]
export function sshArgs(mode, tunnel = false) {
  if (!['alias', 'orbstack'].includes(mode)) throw Error('Unknown SSH mode')
  const fallback =
    mode === 'orbstack'
      ? [
          '-F',
          '/dev/null',
          '-o',
          'HostName=' + boxIp,
          '-o',
          'User=root',
          '-o',
          'IdentityAgent=none',
          '-i',
          join(userInfo().homedir, '.orbstack/ssh/id_ed25519')
        ]
      : []
  return [
    ...fallback,
    ...common,
    ...(tunnel ? [] : ['-o', 'ControlPath=none', '-o', 'ClearAllForwardings=yes'])
  ]
}

export function verifySsh(config) {
  if (
    !/^hostname\s+\S+/im.test(config) ||
    /^\s*(?:localforward|remoteforward|dynamicforward|localcommand)\s+/im.test(config)
  )
    throw Error('Unsafe SSH configuration for box')
}

// Never forward stdout (it can be a copy key), the command, or the
// original exception. Drop sensitive lines including paths with spaces.
export function remoteFailure({ status, stderr, code, signal }) {
  const reason = Number.isInteger(status)
    ? 'exit ' + status
    : code === 'ETIMEDOUT'
      ? 'timed out'
      : /^SIG[A-Z]+$/.test(signal)
        ? signal
        : 'no exit status'
  const text = stripVTControlCharacters(String(stderr ?? '')).trimEnd()
  const tail = text
    .split(/\r\n?|\n/)
    .slice(-20)
    .map((line) => {
      const normalized = line.replace(/\\+/g, '/').replace(/%2f/gi, '/')
      if (
        /(?:\/(?:Users|home|root|srv\/agents\/(?:home|(?:docket|temp-code)-data))|~)(?:\/|\s|$)/i.test(
          normalized
        ) ||
        /token|authorization|bearer|cookie|pass(?:word|wd|phrase)|secret|(?:api|access|private)[ _-]?key|\bkey\s*[:=]|https?:\/\/\S+@/i.test(
          line
        ) ||
        /(?:tc_|github_pat_|gh[pousr]_|sk-|xox[baprs]-|eyJ)[a-zA-Z0-9_.-]+|[a-zA-Z0-9_+=/-]{32,}/.test(
          line
        )
      )
        return '[redacted]'
      return line.slice(0, 512)
    })
  return Error('Box command failed (' + reason + ')' + (text ? '\n' + tail.join('\n') : ''))
}

export function remote(mode, command, timeout = 30000, input) {
  try {
    return execFileSync(ssh, [...sshArgs(mode), 'box', agents + ' ' + command], {
      timeout,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      input,
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })
  } catch (error) {
    throw remoteFailure(error)
  }
}

export function login(
  mode,
  call = remote,
  config = () =>
    execFileSync(ssh, ['-G', ...common, 'box'], {
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'pipe']
    })
) {
  const text = config()
  verifySsh(text)
  if (!text.split(/\r?\n/).includes('hostname ' + boxIp) || !/^user root$/m.test(text))
    throw Error('Unexpected box alias')
  if (!mode) {
    try {
      call('alias', 'true', 15000)
      mode = 'alias'
    } catch {
      call('orbstack', 'true', 15000)
      mode = 'orbstack'
    }
  } else call(mode, 'true', 15000)
  // All expansion and ownership checks must happen *after* sudo.
  const check =
    'sh -ec \'test "$(id -un)" = agents; test "$HOME" = /srv/agents/home; command -v bun >/dev/null; ' +
    'for p in ' +
    repo +
    ' ' +
    base +
    ' ' +
    base +
    '/catalog.json; do test ! -L "$p" && test "$(stat -c %U "$p")" = agents || exit 1; done; echo agents\''
  if (call(mode, check).trim() !== 'agents') throw Error('Box ownership check failed')
  return mode
}

export function destination(marker) {
  if (!/^[a-f0-9]{24}$/.test(marker)) throw Error('Invalid evidence run')
  return base + '/mac-rehearsal/' + marker
}

// Git and scp pass transport flags of their own. Ignore them. Each invocation
// can run just the one fixed command under the same identity as the tunnel.
export function transport(kind, mode, marker, args) {
  const last = args.at(-1)
  let command
  if (kind === 'fetch' && last === "git -c safe.directory=* upload-pack '" + repo + "'")
    command = "git -c 'safe.directory=*' upload-pack " + repo
  else if (kind === 'evidence' && last === 'scp -t ' + destination(marker))
    command = 'scp -t ' + destination(marker)
  else throw Error('Unexpected proof transport command')
  return [...sshArgs(mode), 'box', agents + ' ' + command]
}

export function transfer(mode, marker, files) {
  const target = destination(marker)
  const parent = base + '/mac-rehearsal'
  remote(
    mode,
    "sh -ec 'umask 077; mkdir -p " +
      parent +
      '; test ! -L ' +
      parent +
      '; test "$(stat -c %U ' +
      parent +
      ')" = agents; mkdir ' +
      target +
      "'"
  )
  // One receiver per file so scp cannot select recursive or directory mode.
  for (const file of files) {
    if (!lstatSync(file).isFile()) throw Error('Unexpected evidence file')
    execFileSync('/usr/bin/scp', ['-O', '-q', '-B', '-S', here, file, 'box:' + target], {
      env: { ...process.env, OD_TRANSPORT: 'evidence', OD_IDENTITY: mode, OD_MARKER: marker },
      timeout: 60000,
      stdio: ['ignore', 'ignore', 'pipe']
    })
  }
  const count = remote(
    mode,
    "sh -ec 'cd " +
      target +
      '; test -z "$(find . ! -user agents -print -quit)"; find . -type f | wc -l\''
  )
  if (Number(count) !== files.length) throw Error('Evidence owner or count mismatch')
  return target
}

function scratch(home, tree, commit) {
  if (
    !/^[0-9a-f]{40}$/.test(commit) ||
    tree !== join(home, 'od-proof-src') ||
    realpathSync(home) !== home
  )
    throw Error('Expected the reviewed commit and ~/od-proof-src')
}

export function guardBuild(home, tree, commit) {
  scratch(home, tree, commit)
  if (lstatSync(tree, { throwIfNoEntry: false })) throw Error('Need a fresh ~/od-proof-src')
}

function stamp(home, tree, commit) {
  scratch(home, tree, commit)
  const dir = lstatSync(tree, { bigint: true })
  if (
    !dir.isDirectory() ||
    realpathSync(tree) !== tree ||
    dir.uid !== BigInt(userInfo().uid) ||
    !lstatSync(join(tree, '.git')).isDirectory()
  )
    throw Error('Unsafe proof checkout')
  return JSON.stringify([tree, commit, String(dir.dev), String(dir.ino)])
}

export function markBuild(home, tree, commit) {
  writeFileSync(join(tree, '.git/od-proof-build'), stamp(home, tree, commit), {
    flag: 'wx',
    mode: 0o600
  })
}

export function guardClean(home, tree, commit) {
  const expected = stamp(home, tree, commit)
  const file = join(tree, '.git/od-proof-build')
  if (!lstatSync(file).isFile() || readFileSync(file, 'utf8') !== expected)
    throw Error('Wrong scratch build')
}

async function build(commit) {
  const tree = join(userInfo().homedir, 'od-proof-src')
  const mode = login()
  guardBuild(userInfo().homedir, tree, commit)
  mkdirSync(tree, { mode: 0o700 })
  if (realpathSync(tree) !== tree) throw Error('Unexpected scratch path')
  const env = {
    ...process.env,
    HOME: userInfo().homedir,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null'
  }
  for (const k of Object.keys(env))
    if (/^GIT_(?!CONFIG_NOSYSTEM$|CONFIG_GLOBAL$|TERMINAL_PROMPT$)/.test(k)) delete env[k]
  const run = (cmd, args, extra = {}) =>
    execFileSync(cmd, args, {
      cwd: tree,
      env,
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: 900000,
      ...extra
    })
  const git = (...args) => run('/usr/bin/git', args)
  git('init', '-q')
  git('remote', 'add', 'origin', 'box:' + repo)
  const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
  run(
    '/usr/bin/git',
    [
      'fetch',
      '--no-tags',
      '--depth=1',
      '--upload-pack=git -c safe.directory=* upload-pack',
      'origin',
      commit
    ],
    {
      env: {
        ...env,
        OD_IDENTITY: mode,
        OD_TRANSPORT: 'fetch',
        GIT_SSH_COMMAND: quote(process.execPath) + ' ' + quote(here),
        GIT_SSH_VARIANT: 'ssh'
      }
    }
  )
  git('checkout', '--detach', commit)
  const access = join(tree, 'scripts/one-docket-proof/mac-access.mjs')
  if (!readFileSync(access).equals(readFileSync(here)))
    throw Error('Bootstrap differs from reviewed commit')
  markBuild(userInfo().homedir, tree, commit)
  // The reviewed checkout supplies the same packer and pin checks on both sides.
  const kit = 'scripts/one-docket-proof/mac-kit.mjs'
  const payload = remote(mode, kitCommand, 90000, readFileSync(join(tree, kit)))
  env.BUN_INSTALL_CACHE_DIR = join(tree, '.git/od-cache')
  env.GIT_ALLOW_PROTOCOL = 'file'
  delete env.SSH_ASKPASS
  delete env.SSH_AUTH_SOCK
  run('bun', ['--no-env-file', kit, 'prime'], {
    input: payload,
    stdio: ['pipe', 'inherit', 'inherit']
  })
  run('bun', ['install', '--frozen-lockfile'])
  run('bun', ['--no-env-file', kit, 'verify'])
  const electron = 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'
  if (!existsSync(join(tree, electron))) run('bun', ['node_modules/electron/install.js'])
  if (!existsSync(join(tree, electron))) throw Error('Electron install is empty')
  // The standalone bootstrap can load this helper only after checkout.
  const { checkNative } = await import(
    pathToFileURL(join(tree, 'scripts/one-docket-proof/native.mjs')).href
  )
  checkNative(tree, 'darwin', run)
  run('node', [
    '--max-old-space-size=8192',
    'node_modules/electron-vite/bin/electron-vite.js',
    'build'
  ])
  for (const f of [
    'out/main/boot.js',
    'out/main/index.js',
    'out/preload/index.js',
    'out/renderer/index.html',
    electron
  ])
    if (!lstatSync(join(tree, f)).isFile()) throw Error('Missing ' + f)
  console.log('Built', commit, 'in', tree)
}

if (process.argv[1] === here) {
  if (process.platform !== 'darwin') throw Error('Mac only')
  process.umask(0o077)
  const { OD_TRANSPORT, OD_IDENTITY, OD_MARKER } = process.env
  if (OD_TRANSPORT)
    execFileSync(ssh, transport(OD_TRANSPORT, OD_IDENTITY, OD_MARKER, process.argv.slice(2)), {
      stdio: 'inherit',
      timeout: 180000
    })
  else if (process.argv[2] === 'build') await build(process.argv[3])
  else if (process.argv[2] === 'login')
    console.log('Verified box login and agents ownership via', login())
  else throw Error('Use login or build COMMIT')
}
