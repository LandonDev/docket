import { checkRun } from './audit.mjs'
import { existsSync, realpathSync, rmSync } from 'node:fs'
import { read, root } from './data.mjs'

const [action, name] = process.argv.slice(2)
if (process.cwd() !== root || !/^(box-copy|window-[1-9]\d{3,4})$/.test(name))
  throw Error('Use ./proof')
if (existsSync(name)) {
  if (realpathSync(name) !== root + '/' + name) throw Error('Unexpected run path')
  const run = read(name + '/run.json')
  if (run.mode === 'window') (await import('./window.mjs')).revoke(name, run)
  const last = existsSync(name + '/audit.json') && read(name + '/audit.json')
  if (action === 'stop' || last.liveKeys !== 0 || last.livePairings !== 0) checkRun(name, run)
  if (action === 'clean') rmSync(name, { recursive: true })
}
