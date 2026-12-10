import { app, dialog } from 'electron'
import { rmSync } from 'node:fs'
import type { HardwareRead } from '../shared/hardware'
import { runCopyChoice, takeHeldMark, writeHeldMark } from './copyChoice'
import { hostLabel } from './hostLabel'
import { keeperPaths, noteLeaving } from './keeper'
import { loadEnvironment, takeIdentity } from './server/remote/environment'
import { startFresh, startFreshBoot, vaultBusy } from './startFresh'

/**
 * The copy's choice wired to Electron (copyChoice.ts): run after ready, before the vault, the server or a window.
 * `leaving` means the app is quitting or starting again, and the boot goes no further.
 */
export async function copyChoiceAtBoot(opts: { headless: boolean; hardware: HardwareRead | null; dbPath: string }): Promise<'go' | 'leaving'> {
  const userData = app.getPath('userData')
  const environment = loadEnvironment(userData, opts.hardware)
  const heldWords = takeHeldMark(userData)
  const fresh = startFreshBoot()
  // The usual launch: nothing to ask, and the database stays shut.
  if (!environment.copied && !heldWords && !fresh?.held) return 'go'
  // The vault and the replace link load only for the ask: the boot shell keeps them out of its graph (index.ts).
  const [{ ALIAX_DATA_DIR }, { hostRoads, replaceLink }] = await Promise.all([import('./aliax'), import('./identityReplace')])
  const stamp = opts.hardware?.stamp
  return runCopyChoice({
    headless: opts.headless,
    env: process.env,
    copied: environment.copied,
    heldWords,
    fresh,
    replace: stamp ? replaceLink(hostRoads(opts.dbPath), { environmentId: environment.id, hardware: stamp, model: opts.hardware?.model ?? null, name: hostLabel() }) : null,
    ask: async (d) =>
      (await dialog.showMessageBox({ type: 'warning', message: d.message, detail: d.detail, buttons: d.buttons, defaultId: d.defaultId, cancelId: d.cancelId, noLink: true })).response,
    busy: () => vaultBusy(ALIAX_DATA_DIR, pidAlive),
    takeIdentity: () => void takeIdentity(userData, opts.hardware),
    startFresh: () =>
      startFresh({
        userData,
        pid: process.pid,
        now: Date.now(),
        restart: () => {
          // Explicit arguments: a relaunch with none copies this process's own command line.
          app.relaunch({ args: process.argv.slice(1) })
          app.exit(0)
        }
      }),
    quit: () => {
      // His Quit: the keeper (keeper.ts) must not open it again.
      rmSync(keeperPaths(userData).marker, { force: true })
      app.exit(0)
    },
    log: (line) => console.log(`[identity] ${line}`)
  })
}

/**
 * A host turned this running computer away as another's (`identity-held`, remote/peerIdentity.ts): write the mark
 * and start again into the copy's choice. A headless host only logs it.
 */
export function identityHeldWhileRunning(opts: { headless: boolean; host: string; words: string }): void {
  console.warn(`[identity] ${opts.host} turned this computer away: ${opts.words}`)
  if (opts.headless) return
  writeHeldMark(app.getPath('userData'), opts.words)
  noteLeaving('relaunch')
  app.relaunch({ args: process.argv.slice(1) })
  app.quit()
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
