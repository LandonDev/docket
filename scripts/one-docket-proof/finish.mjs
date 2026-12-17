import { checkRun } from './audit.mjs'
import { existsSync, realpathSync, rmSync } from 'node:fs'
import { helperDir, read, root } from './data.mjs'

const [action, name] = process.argv.slice(2)
if (process.cwd() !== root || !/^(box-copy|window-[1-9]\d{3,4})$/.test(name))
  throw Error('Use ./proof')
if (existsSync(name)) {
  if (realpathSync(name) !== root + '/' + name) throw Error('Unexpected run path')
  const run = read(name + '/run.json')
  if (run.mode === 'window') (await import('./window.mjs')).revoke(name, run)
  if (action === 'stop' || run.mode === 'window') checkRun(name, run)
  if (action === 'clean') {
    if (name === 'box-copy' && run.mode === 'copy' && run.commit)
      rmSync(helperDir(run.commit), { recursive: true, force: true })
    rmSync(name, { recursive: true })
  }
}
