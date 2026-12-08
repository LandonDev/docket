import { describe, expect, it } from 'vitest'
import { NOT_DEV_RUNNER, notDevServer, underRunner } from './devServerRules'

describe("the repository's own proofs are never dev servers", () => {
  it('refuses the measured command lines, by the listener or any process above it', () => {
    for (const line of [
      'bun --preload scripts/lib/electron-stub.ts scripts/e2e-queue.ts',
      'node scripts/.out/e2e-quota-routing.mjs',
      '/srv/agents/home/.bun/bin/bun scripts/e2e-cross-host-threads.ts --fast',
      'bun --preload scripts/lib/electron-stub.ts scripts/capture-swift-fixtures.ts',
      'bun --preload ./scripts/lib/electron-stub.ts scripts/lib/soakHost.ts',
      '/srv/agents/home/.bun/bin/bun --preload /srv/agents/work/temp-code/scripts/lib/electron-stub.ts /srv/agents/work/temp-code/scripts/lib/soakHost.ts',
      'bun scripts/measure-renderer-soak.ts --gate',
      'bun scripts/soak-host-check.ts'
    ]) {
      expect(NOT_DEV_RUNNER.test(line), line).toBe(true)
      expect(notDevServer(41234, 'node', line), line).toBe('a test run or the gate')
      expect(underRunner(['node /tmp/tc-e2e/fake-provider.mjs', line]), line).toBe(true)
    }
  })
  it('still admits dev servers', () => {
    for (const line of ['bun run dev', 'node node_modules/.bin/vite', 'next dev', 'bun src/server.ts', 'node scripts/serve.mjs', 'bun scripts/dev-proxy.ts']) {
      expect(NOT_DEV_RUNNER.test(line), line).toBe(false)
      expect(notDevServer(5173, 'node', line), line).toBeNull()
    }
  })
})

describe("Antigravity's agy acp keeps its language server's ports to itself", () => {
  it('is never a dev server, by its command line or its process name', () => {
    for (const line of [
      'agy acp',
      '/srv/agents/home/.local/bin/agy acp --gemini-dir /data/antigravity-accounts/a --app-data-dir antigravity-acp',
      '/tmp/agy-probe/bin/antigravity acp',
      'C:\\Users\\x\\AppData\\Local\\agy\\bin\\agy.exe acp --gemini-dir C:\\x'
    ]) {
      expect(notDevServer(38211, null, line), line).not.toBeNull()
    }
    expect(notDevServer(38211, 'agy', null)).toBe('infrastructure (agy)')
    expect(notDevServer(38211, 'antigravity', null)).toBe('infrastructure (antigravity)')
  })
  it('leaves a command that only mentions it alone', () => {
    for (const line of ['bun run dev -- --name agy', 'node scripts/serve.mjs agy acp', 'vite --open agy']) {
      expect(notDevServer(5173, 'node', line), line).toBeNull()
    }
  })
})

describe("an Antigravity thread's app tools stay on its own computer", () => {
  it('the app bridge in its HTTP mode is never a dev server, by its command line', () => {
    for (const line of [
      '/usr/bin/node /srv/agents/temp-code/scripts/app-mcp-bridge.mjs',
      '/Applications/Docket.app/Contents/MacOS/Docket /Applications/Docket.app/Contents/Resources/app.asar.unpacked/scripts/app-mcp-bridge.mjs'
    ]) {
      expect(notDevServer(41234, 'node', line), line).toBe('an MCP server, proxy or debugger')
    }
  })
})
