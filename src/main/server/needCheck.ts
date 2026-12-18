import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { SessionMeta } from '@shared/events'
import { fencedSession, protectedBatchThread } from '@shared/work/ids'
import { spawnLowered } from './childPriority'
import { commandShell, shellLine } from './loginShell'
import { rulesFor } from './orchestration'
import { adoptTree, killTree, treeSpawnOptions } from './procTree'
import { CALL_MARK, guardInstanceEnv, THREAD_MARK } from './processGuard'

/** A private part of the local batch row. Neither the command nor the
 * folder belongs on a board push, a phone notice or a master's prompt. */
export type NeedCheck = { host: string; cwd: string; command: string }

export function canCheck(master: SessionMeta, host?: string): boolean {
  return (
    !!host &&
    !!master.isMaster &&
    !master.parentId &&
    !master.archived &&
    master.permission === 'auto' &&
    !fencedSession(master) &&
    !protectedBatchThread(master) &&
    master.agentType !== 'reviewer' &&
    master.agentType !== 'explorer' &&
    (master.threadType === 'chat' || master.threadType === 'implementation' || master.threadType === 'orchestration') &&
    !!master.cwd &&
    isAbsolute(master.cwd) &&
    rulesFor(master).conduct.selfShell
  )
}

/** Same shell, priority, descriptor and process-tree rules as a batch
 * command. No input or captured output. Pass only login and OS basics. */
export async function runNeedCheck(id: string, check: NeedCheck, signal: AbortSignal, timeout = 5_000): Promise<boolean> {
  if (signal.aborted) return false
  const shell = commandShell()
  const env: NodeJS.ProcessEnv = { ...guardInstanceEnv(), [THREAD_MARK]: id, [CALL_MARK]: 'need-' + randomUUID() }
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'SHELL',
    'LANG',
    'TMPDIR',
    'TEMP',
    'TMP',
    'SystemRoot',
    'ComSpec',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'ProgramFiles',
    'PATHEXT'
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const child = adoptTree(
    spawnLowered('job')(shell.file, shell.args(shellLine(check.command, shell)), {
      cwd: check.cwd,
      ...treeSpawnOptions(),
      ...shell.options,
      stdio: 'ignore',
      env
    })
  )
  return new Promise((resolve) => {
    let stopped = false
    const kill = () => {
      stopped = true
      if (child.pid && !killTree(child.pid, 'SIGKILL')) child.kill('SIGKILL')
    }
    const timer = setTimeout(kill, timeout)
    signal.addEventListener('abort', kill, { once: true })
    const finish = (ok: boolean) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      // A shell that has already returned can still have background jobs.
      if (child.pid && process.platform !== 'win32') killTree(child.pid, 'SIGKILL')
      resolve(ok && !stopped && !signal.aborted)
    }
    child.once('error', () => finish(false))
    child.once('exit', (code) => finish(code === 0))
  })
}
