/**
 * The live proof's Google sign-in, on G5's own AntigravitySignIn with the
 * real agy, in the proof folder's profiles (docs/agents/antigravity.md,
 * "Live proof"). No Aliax vault: the proof's rows are <proof>/rows.json.
 *
 *   bun --preload scripts/lib/electron-stub.ts scripts/agy-live/login.ts <proof> [start|check]
 *
 * start  agy's login link to <proof>/link; then waits up to ten minutes for
 *        <proof>/code (his code, written 0600), reads and deletes it at
 *        once, gives it to that login's agy, and says how it ended.
 * link-only  the link heard, then the login stopped (the signed-out run).
 * check  whether each profile's agy is signed in (initialize, session/new).
 *
 * Says nothing of the account: whether agy's output named an email is all
 * it tells. agy's own login output is kept scrubbed in <proof>/login-out.txt.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agyLoginEmail } from '../../src/shared/antigravitySignIn'
import { configureAntigravityProfiles, profileDir, removeProfile } from '../../src/main/server/antigravityProfiles'
import { AntigravitySignIn } from '../../src/main/server/antigravitySignIn'
import { scrub } from './scrub'

const [root, mode = 'start'] = process.argv.slice(2)
if (!root) throw new Error('name the proof folder')
const say = (line: string): void => {
  const at = new Date().toISOString()
  writeFileSync(join(root, 'login.log'), `${at} ${line}\n`, { flag: 'a', mode: 0o600 })
  console.log(line)
}
configureAntigravityProfiles({ root: join(root, 'antigravity-accounts') })

type Row = { name: string; accountId: string; nickname: string; emailFound: boolean }
const rowsFile = join(root, 'rows.json')
const rows = (): Row[] => (existsSync(rowsFile) ? JSON.parse(readFileSync(rowsFile, 'utf8')) : [])
let heard = ''

const signIn = new AntigravitySignIn({
  binary: async () => ({ path: join(root, 'bin', 'agy') }),
  spawn: (path, args, env) => {
    const child = spawn(path, args, { env, stdio: 'pipe' })
    if (args.includes('--login')) {
      child.stdout.on('data', (c) => (heard += String(c)))
      child.stderr.on('data', (c) => (heard += String(c)))
    }
    return child
  },
  profileDir,
  removeProfile,
  // the proof keeps no email: only whether agy's output named one
  rows: () => rows().map((r) => ({ ...r, email: undefined }) as never),
  save: ({ slot, label, email }) => {
    const row: Row = { name: `${slot}@proof`, accountId: slot, nickname: label, emailFound: !!email }
    writeFileSync(rowsFile, JSON.stringify([...rows().filter((r) => r.accountId !== slot), row], null, 2), { mode: 0o600 })
    return { ...row, email } as never
  },
  deleteRow: (name) => writeFileSync(rowsFile, JSON.stringify(rows().filter((r) => r.name !== name), null, 2), { mode: 0o600 }),
  setSignedIn: () => undefined
})

/** agy's login output, scrubbed, and his code taken out wherever agy repeated it. */
const keepOutput = (pasted?: string): void => {
  const out = pasted?.trim() ? heard.split(pasted.trim()).join('<code>') : heard
  writeFileSync(join(root, 'login-out.txt'), out.split('\n').map(scrub).join('\n'), { mode: 0o600 })
}

if (mode === 'check') {
  for (const row of rows()) say(`check ${row.accountId}: signed in ${await signIn.signedIn(row.accountId)}`)
  process.exit(0)
}

const codeFile = join(root, 'code')
rmSync(codeFile, { force: true })
rmSync(join(root, 'link'), { force: true })
const started = await signIn.start({})
if (!started.url) {
  say(`start: no link; agy says it is signed in already (${JSON.stringify(started)})`)
  keepOutput()
  process.exit(0)
}
if (mode === 'link-only') {
  say(`link heard: ${/^https:\/\/accounts\.google\.com\//.test(started.url)}`)
  await signIn.cancel(started.loginId)
  keepOutput()
  process.exit(0)
}
writeFileSync(join(root, 'link'), `${started.url}\n`, { mode: 0o600 })
say('link written; waiting for the code')
const deadline = Date.now() + 10 * 60_000
let code: string | null = null
while (Date.now() < deadline && code === null) {
  if (existsSync(codeFile)) {
    code = readFileSync(codeFile, 'utf8')
    rmSync(codeFile, { force: true })
  } else await new Promise((r) => setTimeout(r, 500))
}
rmSync(join(root, 'link'), { force: true })
if (code === null) {
  say('no code in ten minutes; login stopped')
  await signIn.cancel(started.loginId)
  keepOutput()
  process.exit(1)
}
const ended = await signIn.code({ loginId: started.loginId, code, label: 'Proof' })
keepOutput(code)
code = null
say(ended.ok ? `signed in: slot ${ended.account.slot}, email named in agy's output: ${agyLoginEmail(heard) !== undefined || rows().some((r) => r.emailFound)}, email-like text in output: ${/@[A-Za-z0-9-]+\./.test(heard)}` : `refused: ${ended.error}`)
if (ended.ok) say(`check: signed in ${await signIn.signedIn(ended.account.slot)}`)
signIn.close()
process.exit(ended.ok ? 0 : 1)
