import { describe, expect, it } from 'vitest'
import { classifyCommand, commandKey, loadClass } from './commands'

/** classify.py's EXAMPLES: command, primary, pure, and the detail (or top-level field) it checks. */
const EXAMPLES: [string, string, boolean, Record<string, unknown>][] = [
  ['cd /srv/agents/work/temp-code/.claude/worktrees/x && bun run typecheck 2>&1 | tail -20', 'typecheck', true, {}],
  ['export PATH=/srv/agents/home/.bun/bin:$PATH; NODE_ENV=test bunx vitest run src/main/a.test.ts src/shared/b.test.ts 2>&1 | tail -30', 'vitest_files', true, { vitest_n: 2 }],
  ['NODE_ENV=test npx vitest run --reporter=dot', 'vitest_suite', true, {}],
  ['NODE_ENV=test bunx vitest run --project node -t "keeps order" src/x.test.ts', 'vitest_files', true, { vitest_n: 1 }],
  ["/bin/bash -lc '/srv/agents/home/.bun/bin/bun run typecheck'", 'typecheck', true, {}],
  ['NODE_ENV=test /srv/agents/home/.bun/bin/bunx vitest run src/a.dom.test.tsx', 'vitest_files', true, { vitest_n: 1 }],
  ['bun scripts/measure-renderer-soak.ts --gate --scene switch', 'soak', true, {}],
  ["cat > src/x.dom.test.tsx <<'EOF' \\n // @vitest-environment jsdom \\n import x from 'y' \\n EOF \\n NODE_ENV=test bunx vitest run src/x.dom.test.tsx", 'vitest_files', true, {}],
  ['/bin/bash -lc "PATH=/srv/agents/home/.bun/bin:$PATH bun run typecheck:node"', 'typecheck_node', true, {}],
  ['bunx tsc --noEmit -p tsconfig.web.json --composite false', 'typecheck_web', true, {}],
  ['.temp-code/bin/heavy --tc bun run typecheck', 'typecheck', true, { heavy: true }],
  ['heavy bun run gate --tier commit 2>&1 | tail -40', 'gate', true, { gate_tier: 'commit' }],
  ['bun scripts/gate.ts --tier commit --only guards', 'gate', true, { gate_only: 'guards' }],
  ['bun run typecheck && NODE_ENV=test bunx vitest run src/a.test.ts', 'typecheck', false, {}],
  ['git fetch origin && git rebase origin/master', 'git_rebase', false, {}],
  ['git rebase --continue', 'git_rebase', true, { rebase_op: '--continue' }],
  ['git commit -m "bun run typecheck passes; vitest too"', 'git_commit', true, {}],
  ["git add -A && git commit -q -F - <<'EOF'\nbun run gate --tier publish\nEOF", 'git_commit', true, {}],
  ['timeout 600 bun run ui:preview -- --shot settings 2>&1 | tail', 'ui_preview', true, { shot: true }],
  ['env -u ELECTRON_RUN_AS_NODE TEMP_CODE_USER_DATA=/tmp/x TEMP_CODE_DEBUG_PORT=9224 nohup bun run dev > /tmp/dev.log 2>&1 &', 'dev_instance', true, {}],
  ['bun scripts/e2e-updater.ts --win', 'e2e', true, { e2e: 'updater' }],
  ['bun run script:e2e-skills-drivers', 'e2e', true, { e2e: 'skills-drivers' }],
  ['bun install --frozen-lockfile 2>&1 | tail -3', 'bun_install', true, { frozen: true }],
  ['git worktree add .claude/worktrees/foo -b foo master && ln -s ../../../node_modules .claude/worktrees/foo/node_modules', 'git_worktree_add', true, {}],
  ['until grep -q done /tmp/x.log; do sleep 5; done; tail -3 /tmp/x.log', 'wait_loop', true, {}],
  ['sleep 240; tail -5 /tmp/gate.log', 'sleep', true, {}],
  ['cat package.json | grep vitest', 'other', true, {}],
  ['python3 analyse.py', 'other', false, {}],
  ['npx electron-vite build 2>&1 | tail -5', 'build', true, {}],
  ['bun run build', 'build', true, {}],
  ['bun run check:bundle', 'check_bundle', true, {}],
  ['bun run gen:swift', 'gen_swift', true, {}],
  ['bash -c "cd /tmp && bun run journeys --only J-computers"', 'journeys', true, {}],
  ['bun run script:docket-walk', 'docket_walk', true, {}],
  ['swift test --package-path ios/TempCodeClient', 'swift', true, {}],
  ['bun scripts/release.ts', 'release', true, {}],
  ['git push origin HEAD:master', 'git_push', true, { push_master: true }],
  ['bun test src/x.test.ts', 'bun_test', true, {}],
  ['echo "bun run typecheck" > notes.txt', 'other', true, {}]
]

describe('classifyCommand', () => {
  it.each(EXAMPLES)('%s', (command, primary, pure, extra) => {
    const c = classifyCommand(command)
    expect(c.primary).toBe(primary)
    expect(c.pure).toBe(pure)
    expect({ ...c, ...c.detail }).toMatchObject(extra)
  })

  it('keeps the folders it changes into, inside bash -c too', () => {
    expect(classifyCommand('cd /a && bash -c "cd /b && bun run build"').dirs).toEqual(['/a', '/b'])
  })
})

describe('commandKey', () => {
  const key = (command: string): string | null => commandKey(classifyCommand(command))

  it('keys a typecheck however it is run', () => {
    expect(key('bun run typecheck')).toBe('typecheck')
    expect(key('/srv/agents/home/.bun/bin/bun run typecheck')).toBe('typecheck')
    expect(key('/bin/bash -lc "cd /x && bun run typecheck"')).toBe('typecheck')
    expect(key('.temp-code/bin/heavy --tc bun run typecheck')).toBe('typecheck')
  })

  it('keys vitest by its filters', () => {
    expect(key('NODE_ENV=test bunx vitest run src/a.test.ts')).toBe('vitest/1/explicit')
    expect(key('NODE_ENV=test bunx vitest run src/main/server/eta')).toBe('vitest/1/pattern')
    expect(key('NODE_ENV=test bunx vitest run src/a.test.ts src/b.test.ts src/c.dom.test.tsx src/eta')).toBe('vitest/4-10/pattern')
    expect(key('NODE_ENV=test bunx vitest run')).toBe('vitest/whole')
  })

  it('keys an e2e by its script and the gate by what it runs', () => {
    expect(key('bun scripts/e2e-updater.ts --win')).toBe('e2e/updater')
    expect(key('bun run gate --only guards')).toBe('gate/guards')
    expect(key('bun run gate --tier publish')).toBe('gate/publish')
    expect(key('bun run gate')).toBe('gate/commit')
  })

  it('never matches a quoted string', () => {
    expect(key('git commit -m "bun run typecheck passes"')).toBe('git_commit')
  })

  it('keeps nothing for waits and reads', () => {
    expect(key('sleep 30')).toBeNull()
    expect(key('until grep -q done log; do sleep 5; done')).toBeNull()
    expect(key('ls -la')).toBeNull()
    expect(key('python3 analyse.py')).toBeNull()
  })

  it('keys a chain by its kinds, or by its primary when a wait is in it', () => {
    expect(key('bun run typecheck && NODE_ENV=test bunx vitest run src/a.test.ts')).toBe('chain/typecheck+vitest')
    expect(key('git fetch origin && git rebase origin/master')).toBe('chain/git_fetch+git_rebase')
    expect(key('bun run build && bun run typecheck && bunx vitest run a.test.ts && git commit -m x')).toBe('chain/build+typecheck+vitest')
    expect(key('until test -f x; do sleep 5; done; bun run build')).toBe('build')
  })
})

describe('loadClass', () => {
  it('names the kinds that stretch with load', () => {
    expect(loadClass('typecheck')).toBe('tsc')
    expect(loadClass('gate')).toBe('tsc')
    expect(loadClass('e2e')).toBe('build')
    expect(loadClass('vitest_files')).toBe('tests')
    expect(loadClass('git_commit')).toBeNull()
    expect(loadClass('bun_install')).toBeNull()
  })
})
