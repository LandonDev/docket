// Check with the Electron binary that launches the proof. A system Node
// process can load a different ABI and give a misleading result.
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'

const probe = [
  "if (process.versions.electron !== require('./node_modules/electron/package.json').version) throw Error('Unexpected Electron version')",
  "require('node-pty')",
  "console.log('node-pty loaded in Electron', process.versions.electron, 'ABI', process.versions.modules)"
].join('; ')

export function checkNative(tree, platform, run) {
  // Rebuilding through a worktree's node_modules symlink can change the
  // installation another window or the live service is using.
  for (const path of ['node_modules', 'node_modules/node-pty', 'node_modules/electron']) {
    if (realpathSync(join(tree, path)) !== join(tree, path))
      throw Error('Use a private node_modules in the proof checkout before rebuilding')
  }
  const mac = platform === 'darwin'
  if (!mac && platform !== 'linux') throw Error('Unsupported proof platform')
  const electron = join(
    tree,
    'node_modules/electron/dist',
    mac ? 'Electron.app/Contents/MacOS/Electron' : 'electron'
  )
  const check = () =>
    run(electron, ['-e', probe], {
      env: { ELECTRON_RUN_AS_NODE: '1', PATH: '/usr/bin:/bin', HOME: userInfo().homedir },
      timeout: 30000
    })
  if (!mac) {
    run(join(tree, 'node_modules/.bin/electron-builder'), ['install-app-deps'], { timeout: 150000 })
    check()
    return
  }
  try {
    check()
  } catch {
    console.error('Electron could not load node-pty. Running the project postinstall once.')
    run('bun', ['run', 'postinstall'])
    check()
  }
}

export function boxNative(tree) {
  checkNative(tree, 'linux', (command, args, options) =>
    execFileSync(command, args, {
      cwd: tree,
      env: { PATH: '/srv/agents/home/.bun/bin:/usr/bin:/bin', HOME: userInfo().homedir },
      stdio: ['ignore', 'inherit', 'inherit'],
      ...options
    })
  )
}
