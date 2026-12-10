import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { installOverSsh, remoteCommand, sshArgs, sshTarget, tailLines } from './overSsh'

const LINK = 'https://box.example.com/setup#v1.ABCDE-FGHIJ.' + 'k'.repeat(43)
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A fake ssh: records its argv and runs the far command in a local sh, with an installer from a folder in place of curl's. */
function fakeSsh(installer: string, opts: { exit?: number; say?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tc-ssh-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'install.sh'), installer)
  // curl -fsSL URL: the folder's install.sh.
  writeFileSync(join(dir, 'curl'), `#!/bin/sh\ncat "${dir}/install.sh"\n`)
  chmodSync(join(dir, 'curl'), 0o755)
  const ssh = join(dir, 'ssh')
  writeFileSync(
    ssh,
    `#!/bin/sh
printf '%s\\n' "$@" > "${dir}/argv"
${opts.say ? `echo "${opts.say}" >&2` : ''}
${opts.exit !== undefined ? `exit ${opts.exit}` : ''}
for last; do :; done
PATH="${dir}:$PATH" TMPDIR="${dir}" exec sh -c "$last"
`
  )
  chmodSync(ssh, 0o755)
  return { dir, ssh }
}

describe('setup over SSH', () => {
  it('takes host and user@host, and nothing that could be an option or a command', () => {
    expect(sshTarget(' mini.local ')).toBe('mini.local')
    expect(sshTarget('landon@10.0.0.4')).toBe('landon@10.0.0.4')
    for (const bad of ['-oProxyCommand=x', 'a b', 'host;rm', '$(x)', 'a@b@c', '']) expect(sshTarget(bad)).toBeNull()
  })

  it('asks no password and carries the link in no argument', () => {
    const args = sshArgs('mini.local')
    expect(args).toContain('BatchMode=yes')
    expect(args.join(' ')).not.toContain('setup#')
    expect(remoteCommand()).toContain('releases/latest/download/install.sh')
    // The far command is plain sh.
    expect(spawnSync('sh', ['-n', '-c', remoteCommand()]).status).toBe(0)
  })

  it('hands the link to the installer through a private file it deletes, and answers what it said', async () => {
    const { dir, ssh } = fakeSsh(`f=$DOCKET_SETUP_LINK_FILE
[ "$(stat -c %a "$f")" = 600 ] || { echo "Docket was not installed: the link file is readable by others"; exit 1; }
head -n 1 "$f" > "${'$'}{TMPDIR}/got"; rm -f "$f"
echo "Installed Docket 1.0.9."
`)
    const answer = await installOverSsh('landon@mini.local', LINK, { ssh })
    expect(answer).toEqual({ ok: true, lines: ['Installed Docket 1.0.9.'] })
    expect(readFileSync(join(dir, 'got'), 'utf8').trim()).toBe(LINK)
    expect(readFileSync(join(dir, 'argv'), 'utf8')).not.toContain('ABCDE')
    // Nothing of the link is left there.
    expect(spawnSync('sh', ['-c', `grep -rl ABCDE "${dir}" | grep -v /got`]).stdout.toString()).toBe('')
  })

  it("says ssh's refusals in his words, and the installer's own", async () => {
    expect(await installOverSsh('mini.local', LINK, { ssh: fakeSsh('', { exit: 255, say: 'landon@mini.local: Permission denied (publickey).' }).ssh })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('SSH refused the key')
    })
    expect(await installOverSsh('mini.local', LINK, { ssh: fakeSsh('', { exit: 255, say: 'ssh: connect to host mini.local port 22: Connection refused' }).ssh })).toMatchObject({
      reason: expect.stringContaining('Remote Login')
    })
    expect(await installOverSsh('mini.local', LINK, { ssh: fakeSsh('echo "Docket was not installed: Docket runs on Apple silicon Macs only."; exit 1').ssh })).toMatchObject({
      reason: 'Docket was not installed: Docket runs on Apple silicon Macs only.'
    })
    expect(await installOverSsh('mini.local', LINK, { ssh: join(tmpdir(), 'no-such-ssh') })).toMatchObject({ reason: 'This Mac has no ssh.' })
    expect(await installOverSsh('-oProxyCommand=x', LINK)).toMatchObject({ ok: false, reason: 'Name the computer as host or user@host.' })
  })

  it('stops an install that runs past its time', async () => {
    const answer = await installOverSsh('mini.local', LINK, { ssh: fakeSsh('sleep 5').ssh, timeoutMs: 200 })
    expect(answer).toMatchObject({ ok: false, reason: 'The install took too long and was stopped.' })
  })

  it('blanks anything shaped like a setup link in what it hands back', () => {
    expect(tailLines(`one\n${LINK}\n\ntwo`)).toEqual(['one', '(the setup link)', 'two'])
  })
})
