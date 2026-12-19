import { describe, expect, it } from 'vitest'
import { SHOWN_MAX, shownCommand } from './commandScrub'

describe('what of a command line may leave the host', () => {
  it('keeps the program and two words that name what runs, from lines the box ran', () => {
    expect(shownCommand('/srv/agents/home/.bun/bin/bun run typecheck')).toBe('bun run typecheck')
    expect(shownCommand('bun scripts/sister-looks.ts --port 34051')).toBe('bun sister-looks.ts')
    expect(shownCommand('/usr/bin/node --max-old-space-size=8192 /srv/x/node_modules/.bin/electron-vite build')).toBe('node electron-vite build')
    expect(shownCommand('timeout --kill-after=30 60m bun run typecheck')).toBe('timeout 60m bun')
    expect(shownCommand('bun --tsconfig-override /x/tsconfig.web.json /x/scripts/review-looks.ts --port 34871')).toBe('bun review-looks.ts')
    expect(shownCommand('npm exec convex@latest mcp start')).toBe('npm exec convex@latest')
    expect(shownCommand('/bin/bash /srv/agents/win-vm/standing/run/watcher.sh')).toBe('bash watcher.sh')
    expect(shownCommand('/usr/libexec/at-spi-bus-launcher')).toBe('at-spi-bus-launcher')
    expect(shownCommand('"/Applications/My App.app/Contents/MacOS/My App" --flag')).toBe('My App')
  })

  it('cuts assignments in front, and env', () => {
    expect(shownCommand('GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123 env FOO=1 bun run deploy')).toBe('bun run deploy')
  })

  it('cuts the word a short or secret-named flag takes', () => {
    expect(shownCommand('curl -H Authorization: Bearer ghp_abcdefghijklmnopqrstu0123 https://api.example.com/v1?key=abc')).toBe('curl https://api.example.com')
    expect(shownCommand('mysql -u root -p hunter2 shop')).toBe('mysql shop')
    expect(shownCommand('gh --token hunter2 --api-key=zzz pr list')).toBe('gh pr list')
    expect(shownCommand('tool --password hunter2 --auth-header hunter3 sync')).toBe('tool sync')
  })

  it("keeps only a URL's scheme and host", () => {
    expect(shownCommand('git clone https://user:hunter2@github.com/x/y.git?t=1')).toBe('git clone https://github.com')
    expect(shownCommand('psql postgres://admin:pw@db.local:5432/app')).toBe('psql postgres://db.local:5432')
  })

  it('cuts Bearer strings, JWTs and key-like runs, also inside a path', () => {
    expect(shownCommand('node send.js Bearer abc.def.ghi')).toBe('node send.js')
    expect(shownCommand('node app.js eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig')).toBe('node app.js')
    expect(shownCommand('node app.js sk-ant-api03-AbCdEf0123456789xyzQ')).toBe('node app.js')
    expect(shownCommand('cat /tmp/keys/AbCdEf0123456789xyzQwErTy')).toBe('cat')
    expect(shownCommand('mail someone@example.com')).toBe('mail')
    // A 16-character hex key, an upper-case one, and a long secret with no digit.
    expect(shownCommand('tool deadbeef12345678 sync')).toBe('tool sync')
    expect(shownCommand('tool DEADBEEFCAFE0001')).toBe('tool')
    expect(shownCommand('tool abcdefghijklmnopqrstuvwxyzABCDEFGH')).toBe('tool')
    // A program whose own file name is a key.
    expect(shownCommand('/tmp/deadbeefcafebabe1234 --serve', 0)).toBe('')
  })

  it('cuts shell text: quotes, pipes, variables', () => {
    expect(shownCommand(`bash -c 'echo $SECRET | curl -d @- x'`)).toBe('bash')
  })

  it('is never longer than the cap, and empty for no program', () => {
    expect(shownCommand(`${'a'.repeat(200)} b`).length).toBeLessThanOrEqual(SHOWN_MAX)
    expect(shownCommand('')).toBe('')
    expect(shownCommand('TOKEN=x')).toBe('')
  })
})
