import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { codeFeature, SERVICE_AGAIN_ENV, SERVICE_AGAIN_EXIT, SERVICE_DIR_ENV, SERVICE_FLAG, SERVICE_SOCKET_ENV } from '@shared/servers/service'
import { namedHome, SSH_AGENT_ENV, SSH_HOME_ENV, SSH_PROGRAM_ENV } from '../../servers/openssh/config'
import type { ServiceRuntime } from './link'
import { copyProgram, inApp, PROGRAM_ARGS, PROGRAM_DIR } from './macProgram'
import type { ServicePlace } from './place'

/** What the service is given of this process's environment: never a token or a Docket variable of its host's. */
const PASSED = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR', 'SSH_AUTH_SOCK', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME', 'USERDOMAIN', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles',
  // a proof's own, beside its made-up ssh home
  SSH_AGENT_ENV, SSH_PROGRAM_ENV
]
export function serviceEnv(env: NodeJS.ProcessEnv, place: ServicePlace, code?: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const name of PASSED) if (env[name] !== undefined) out[name] = env[name]
  // it cannot tell an isolated instance from his own by itself, and would read the real ~/.ssh
  const home = namedHome(env, true)
  return { ...out, ...(home ? { [SSH_HOME_ENV]: home } : {}), [SERVICE_DIR_ENV]: place.dir, [SERVICE_SOCKET_ENV]: place.socket, ...(code ? { [SERVICE_TREE_ENV]: code } : {}) }
}
/** The staged code-only tree boot.ts takes the service's file from, by its commit; it checks the tree itself. */
export const SERVICE_TREE_ENV = 'DOCKET_SERVERS_TREE'

export interface LaunchOptions {
  place: ServicePlace
  /** the program and what comes before the flag: Docket's own, or Electron and the app's folder in a dev tree */
  program: string
  args: readonly string[]
  /** the service's file as this Docket carries it */
  file: string
  /** the commit of the staged tree this Docket runs from, if it does */
  tree?: string | null
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
}

const LOG_MAX = 1024 * 1024

/** How this host starts, ends and knows its service. On the box it starts nothing: the unit is root's. None for a build that carries no service. */
export function serviceRuntime(o: LaunchOptions): ServiceRuntime | undefined {
  const { place } = o
  if (place.by === 'docket' && !existsSync(o.file)) return undefined
  let carried: string | null | undefined
  const runtime: ServiceRuntime = {
    place,
    carried: () => {
      if (carried === undefined) {
        try {
          carried = codeFeature(createHash('sha256').update(readFileSync(o.file)).digest('hex'))
        } catch {
          carried = null
        }
      }
      return carried
    }
  }
  if (place.by === 'unit') return runtime
  const platform = o.platform ?? process.platform
  const pidFile = join(place.dir, 'service.pid')
  const copied = platform === 'darwin' && inApp(o.program)
  const program = (): [string, readonly string[]] => {
    if (copied) {
      try {
        return [copyProgram(place.dir, o.program), PROGRAM_ARGS]
      } catch (err) {
        console.log(`[servers] the service runs Docket's own program: ${(err as Error).message}`)
      }
    }
    return [o.program, []]
  }
  /** The service that was started last, if it still runs. */
  const running = (): { pid: number; line: string } | null => {
    let pid = 0
    try {
      pid = Number(readFileSync(pidFile, 'utf8'))
    } catch {
      return null
    }
    const line = Number.isInteger(pid) && pid > 1 ? commandLine(pid, platform) : ''
    // not another program that got its number since
    return line.includes(SERVICE_FLAG) ? { pid, line } : null
  }
  const launch = (again: boolean): void => {
    mkdirSync(place.dir, { recursive: true, mode: 0o700 })
    const log = join(place.dir, 'service.log')
    let size = 0
    try {
      size = statSync(log).size
    } catch {
      // the first start
    }
    const out = openSync(log, size > LOG_MAX ? 'w' : 'a', 0o600)
    try {
      // its own process group and no pipe to this one: Docket's end, a crash or an update of its code ends nothing of it
      const [file, more] = program()
      const child = spawn(file, [...o.args, SERVICE_FLAG, ...more], { detached: true, stdio: ['ignore', out, out], env: { ...serviceEnv(o.env ?? process.env, place, o.tree ?? undefined), ...(again ? { [SERVICE_AGAIN_ENV]: '1' } : {}) }, windowsHide: true })
      child.on('error', (err) => console.log(`[servers] the service did not start: ${err.message}`))
      // its first start on Windows: it made the key that seals its keys, and ended to have it written down
      child.once('exit', (code) => void (code === SERVICE_AGAIN_EXIT && !again && launch(true)))
      child.unref()
      if (child.pid) writeFileSync(pidFile, String(child.pid), { mode: 0o600 })
    } finally {
      closeSync(out)
    }
  }
  return {
    ...runtime,
    launch: () => launch(false),
    kill: () => {
      const service = running()
      if (!service) return false
      try {
        process.kill(service.pid, 'SIGTERM')
        return true
      } catch {
        return false
      }
    },
    inTheWay: () => {
      const line = copied ? running()?.line : undefined
      return !!line && !line.includes(join(place.dir, PROGRAM_DIR))
    }
  }
}

function commandLine(pid: number, platform: NodeJS.Platform): string {
  try {
    return platform === 'win32'
      ? execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8', timeout: 10_000, windowsHide: true })
      : execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'args='], { encoding: 'utf8', timeout: 2_000 })
  } catch {
    return ''
  }
}
