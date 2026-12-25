import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { SSH_AGENT_ENV, SSH_HOME_ENV, SSH_PROGRAM_ENV } from './config'

/** A made-up home with an `.ssh` of its own, named to everything here that reads one; the real `~/.ssh` and agent are never touched. */
export interface MadeHome {
  dir: string
  ssh: string
  /** writes a file of `.ssh`, and answers its path */
  put(name: string, text: string): string
  /** makes a key pair there, and answers its private file */
  key(name: string, o?: { type?: string; passphrase?: string }): string
  /** signs a public key with another one, as a certificate authority does */
  certify(ca: string, key: string, principals: string): string
  stop(): Promise<void>
}

export function madeHome(): MadeHome {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'docket-home-')))
  if ([homedir(), userInfo().homedir].some((h) => dir === realpathSync(h) || dir.startsWith(join(realpathSync(h), '.ssh')))) throw new Error('that is the real home')
  const ssh = join(dir, '.ssh')
  mkdirSync(ssh, { mode: 0o700 })
  const was = Object.fromEntries([SSH_HOME_ENV, SSH_AGENT_ENV, SSH_PROGRAM_ENV, 'SSH_AUTH_SOCK'].map((k) => [k, process.env[k]]))
  process.env[SSH_HOME_ENV] = dir
  delete process.env.SSH_AUTH_SOCK
  const put = (name: string, text: string): string => {
    const file = join(ssh, name)
    writeFileSync(file, text, { mode: 0o600 })
    chmodSync(file, 0o600)
    return file
  }
  const keygen = (...args: string[]): void => void execFileSync('ssh-keygen', ['-q', ...args], { stdio: 'pipe' })
  return {
    dir,
    ssh,
    put,
    key: (name, o = {}) => {
      const file = join(ssh, name)
      keygen('-t', o.type ?? 'ed25519', '-N', o.passphrase ?? '', '-C', name, '-f', file)
      return file
    },
    certify: (ca, key, principals) => {
      keygen('-s', ca, '-I', 'docket-test', '-n', principals, `${key}.pub`)
      return `${key}-cert.pub`
    },
    stop: async () => {
      for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]
      else process.env[k] = v
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
