import { constants, closeSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What the system's ssh asks while it signs in (its SSH_ASKPASS), brought here. The program it runs is eleven lines of
 * `sh` in the sign-in's own folder, which only this user may open: it leaves the question in a file and reads the answer
 * from a pipe, so no answer is ever on disk or in a process list. Nothing runs between two questions, and the folder is
 * looked at only while a sign-in is under way.
 */
export interface SshQuestion {
  text: string
  /** ssh only tells: it goes on by itself, as when a security key is touched, and then ends the program */
  notice: boolean
}
export interface SshAnswer {
  /** null: no */
  said: Promise<string | null>
  /** ssh has moved on: the question is no longer asked */
  over?(): void
}

const SCRIPT = `#!/bin/sh
cd "$DOCKET_ASK" || exit 1
mkfifo -m 600 "$$.a" || exit 1
{ printf '%s\\n' "$SSH_ASKPASS_PROMPT"; printf '%s' "$1"; } > "$$.w" && mv "$$.w" "$$.q" || exit 1
IFS= read -r said < "$$.a"
case $said in
+*) printf '%s\\n' "\${said#+}" ;;
*) exit 1 ;;
esac
`
const LOOK_MS = 25

/** Listens in `dir`; `env` goes to ssh. */
export function askpass(dir: string, ask: (q: SshQuestion) => SshAnswer): { env: NodeJS.ProcessEnv; stop(): void } {
  const program = join(dir, 'ask')
  writeFileSync(program, SCRIPT, { mode: 0o700 })
  const open = new Map<string, SshAnswer>()
  const alive = (pid: string): boolean => {
    try {
      process.kill(Number(pid), 0)
      return true
    } catch {
      return false
    }
  }
  const drop = (pid: string): void => {
    open.get(pid)?.over?.()
    open.delete(pid)
  }
  const tell = (pid: string, said: string | null): void => {
    if (!open.has(pid)) return
    try {
      // the program reads by now, or has gone: this never waits for it
      const fd = openSync(join(dir, `${pid}.a`), constants.O_WRONLY | constants.O_NONBLOCK)
      writeSync(fd, said === null ? '-\n' : `+${said.replace(/[\r\n]/g, '')}\n`)
      closeSync(fd)
      drop(pid)
    } catch {
      if (alive(pid)) setTimeout(() => tell(pid, said), LOOK_MS)
      else drop(pid)
    }
  }
  const look = setInterval(() => {
    for (const pid of open.keys()) if (!alive(pid)) drop(pid)
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (!name.endsWith('.q')) continue
      const pid = name.slice(0, -2)
      const words = readFileSync(join(dir, name), 'utf8')
      rmSync(join(dir, name), { force: true })
      const cut = words.indexOf('\n')
      const answer = ask({ notice: words.slice(0, cut) === 'none', text: words.slice(cut + 1) })
      open.set(pid, answer)
      void answer.said.then((said) => tell(pid, said))
    }
  }, LOOK_MS)
  return {
    env: { SSH_ASKPASS: program, SSH_ASKPASS_REQUIRE: 'force', DOCKET_ASK: dir },
    stop: () => {
      clearInterval(look)
      for (const pid of [...open.keys()]) drop(pid)
    }
  }
}
