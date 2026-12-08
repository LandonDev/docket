import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { isProviderCli } from './cliFence'

it('refuses every provider CLI start but a bare --version or --help', () => {
  expect(isProviderCli('/Users/landon/.local/bin/claude', ['--output-format', 'stream-json'])).toBe(true)
  expect(isProviderCli('codex', ['app-server'])).toBe(true)
  expect(isProviderCli('/opt/homebrew/bin/muse', ['serve', '--no-session-log'])).toBe(true)
  expect(isProviderCli('C:\\Users\\x\\AppData\\Roaming\\npm\\codex.cmd', ['app-server'])).toBe(true)
  expect(isProviderCli('/usr/bin/node', ['/app/node_modules/@anthropic-ai/claude-agent-sdk/cli.js', '--output-format', 'stream-json'])).toBe(true)
  expect(isProviderCli('/Users/landon/.local/bin/claude', ['--version'])).toBe(false)
  expect(isProviderCli('/Users/landon/.local/bin/fx', ['--help'])).toBe(false)
  expect(isProviderCli('/Users/landon/.local/bin/fx', ['--help', 'acp'])).toBe(true)
  // Google's agy under either name (the installer's `agy`, the tarball's `antigravity`): no test server starts one.
  expect(isProviderCli('/home/agents/.local/bin/agy', ['acp', '--gemini-dir', '/p', '--app-data-dir', 'antigravity-acp'])).toBe(true)
  expect(isProviderCli('/tmp/agy-probe/bin/antigravity', ['acp'])).toBe(true)
  expect(isProviderCli('C:\\Users\\x\\AppData\\Local\\agy\\bin\\agy.exe', ['usage', '--json'])).toBe(true)
  expect(isProviderCli('/home/agents/.local/bin/agy', ['--version'])).toBe(false)
  expect(isProviderCli('git', ['status'])).toBe(false)
  expect(isProviderCli('/usr/bin/claude-wrapper', ['x'])).toBe(false)
})

// The proof's server runs under node: a named import there must meet the fence too (bun's builtins do not take it).
it('holds a node process whose code imports child_process by name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-cli-fence-'))
  const marker = join(dir, 'ran')
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!/bin/sh\n[ "$1" = "--version" ] && { echo 9.9.9; exit 0; }\ntouch ${JSON.stringify(marker)}\n`)
  chmodSync(claude, 0o755)
  const main = join(dir, 'main.mts')
  writeFileSync(
    main,
    [
      `import { execFile } from 'node:child_process'`,
      `import { promisify } from 'node:util'`,
      `import { fenceProviderClis } from ${JSON.stringify(resolve(__dirname, 'cliFence.ts'))}`,
      `const refused = fenceProviderClis(undefined, () => {})`,
      `const { execFileSync, spawnSync } = await import('node:child_process')`,
      `const version = execFileSync(${JSON.stringify(claude)}, ['--version'], { encoding: 'utf8' }).trim()`,
      `const run = spawnSync(${JSON.stringify(claude)}, ['--output-format', 'stream-json'])`,
      `const later = await promisify(execFile)(${JSON.stringify(claude)}, ['app-server']).then(() => 0, (e) => e.code)`,
      `console.log(JSON.stringify({ version, status: run.status, later, refused: refused.map((r) => r.args[0]) }))`
    ].join('\n')
  )
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', main], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
  expect(out.stderr).toBe('')
  expect(JSON.parse(out.stdout.trim())).toEqual({ version: '9.9.9', status: 127, later: 127, refused: ['--output-format', 'app-server'] })
  expect(existsSync(marker)).toBe(false)
})

it('the iOS test server holds its harnesses unless TC_TEST_NO_HARNESS=0', () => {
  const server = readFileSync(resolve(__dirname, '../ios-client-test-server.ts'), 'utf8')
  // The fence is set before any server module loads: noHarness.ts is the first import.
  expect(server.match(/^import .*$/m)?.[0]).toBe("import { idleDrivers, noHarness } from './lib/noHarness'")
  expect(server).toContain('if (noHarness) idleDrivers(BUILT_IN_DRIVERS)')
  const helper = readFileSync(resolve(__dirname, 'noHarness.ts'), 'utf8')
  for (const lock of ["TC_TEST_NO_HARNESS ??= '1'", "TEMP_CODE_WARM_HARNESS = '0'", "TEMP_CODE_NO_PROVIDER_CLI = '1'", 'fenceProviderClis()']) expect(helper).toContain(lock)
})
