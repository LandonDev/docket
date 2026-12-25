import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/** The nightly clean-up of /tmp: the shipped rule and the keep list, run by the real systemd-tmpfiles on a folder of our own. */
const tmpfiles = process.platform === 'linux' && spawnSync('systemd-tmpfiles', ['--version']).status === 0
const rule = readFileSync(join(__dirname, 'tmp.conf'), 'utf8')

describe.skipIf(!tmpfiles)('the nightly clean-up of /tmp', () => {
  let root: string
  let tmp: string
  // In /tmp itself: the keep list reads only paths there.
  beforeEach(() => {
    root = mkdtempSync('/tmp/tc-clean-')
    tmp = join(root, 'tmp')
    mkdirSync(tmp)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const file = (...path: string[]): string => {
    const p = join(tmp, ...path)
    mkdirSync(join(p, '..'), { recursive: true })
    writeFileSync(p, 'x')
    return p
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const keep = () => {
    const out = join(root, 'keep.conf')
    execFileSync('bash', [join(__dirname, 'tmp-keep.sh'), out, join(root, 'repos')], { stdio: ['ignore', 'ignore', 'ignore'] })
    return out
  }
  /** One night over our folder: the shipped line, its path, owner and 30 days made ours. */
  const clean = (line: string, ...more: string[]) => {
    const me = userInfo()
    const conf = join(root, 'tmp.conf')
    writeFileSync(conf, line.replace('/tmp 1777 root root', `${tmp} 0755 ${me.uid} ${me.gid}`).replace('30d', '2s'))
    spawnSync('systemd-tmpfiles', ['--clean', conf, ...more])
  }

  it('drops an old file someone read a moment ago, which Ubuntu’s rule keeps', async () => {
    const [read, unread] = [file('a', 'read'), file('a', 'unread')]
    await wait(3_000)
    // A read in full: relatime writes the new read time, the old one being no later than the write.
    readFileSync(read)
    clean('D /tmp 1777 root root 30d\n')
    expect([existsSync(read), existsSync(unread)]).toEqual([true, false])
    const fresh = file('b', 'fresh')
    clean(rule)
    expect([existsSync(read), existsSync(fresh)]).toEqual([false, true])
  })

  it('keeps a git worktree, a folder in use and a live socket, however old', async () => {
    const tree = file('some tree', 'src', 'old')
    const used = file('used', 'old')
    const loose = file('loose', 'old')
    const admin = join(root, 'repos', 'site', '.git', 'worktrees', 'some-tree')
    mkdirSync(admin, { recursive: true })
    writeFileSync(join(admin, 'gitdir'), `${join(tmp, 'some tree', '.git')}\n`)
    const sock = join(tmp, 'live.sock')
    const server = createServer().listen(sock)
    const child = spawn('sleep', ['30'], { cwd: join(tmp, 'used') })
    try {
      await Promise.all([once(server, 'listening'), once(child, 'spawn')])
      await wait(3_000)
      const list = keep()
      expect(readFileSync(list, 'utf8')).toContain(`x ${tmp}/some?tree\n`)
      expect(readFileSync(list, 'utf8')).not.toMatch(/^x \/tmp\/?$/m)
      clean(rule, list)
      expect([tree, used, sock, loose].map((p) => existsSync(p))).toEqual([true, true, true, false])
      // The emptied folder goes the same night.
      expect(existsSync(join(tmp, 'loose'))).toBe(false)
    } finally {
      child.kill()
      server.close()
    }
  })
})
