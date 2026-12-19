import { describe, expect, it } from 'vitest'
import { endReason } from './endWords'

/** Node's own output for a server whose port is taken, as it prints it. */
const NODE_PORT_TAKEN = `  VITE v6.0.0  ready in 312 ms
node:events:497
      throw er; // Unhandled 'error' event
      ^

Error: listen EADDRINUSE: address already in use :::5173
    at Server.setupListenHandle [as _listen2] (node:net:1908:16)
    at listenInCluster (node:net:1965:12)
    at Server.listen (node:net:2067:7)
Emitted 'error' event on Server instance at:
    at emitErrorNT (node:net:1944:8)
    at process.processTicksAndRejections (node:internal/process/task_queues:82:21) {
  code: 'EADDRINUSE',
  errno: -98,
  syscall: 'listen',
  address: '::',
  port: 5173
}

Node.js v22.11.0
`

const NODE_NO_MODULE = `node:internal/modules/cjs/loader:1228
  throw err;
  ^

Error: Cannot find module '/srv/x/scripts/serve.js'
    at Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)
    at node:internal/main/run_main_module:28:49 {
  code: 'MODULE_NOT_FOUND',
  requireStack: []
}

Node.js v22.11.0
`

describe('why a thing ended, off the end of its output', () => {
  it("reads a taken port from Node's own error, past its stack", () => {
    expect(endReason(NODE_PORT_TAKEN)).toEqual({ kind: 'port-taken', port: 5173 })
    expect(endReason('error when starting dev server:\nError: Port 5174 is already in use')).toEqual({ kind: 'port-taken', port: 5174 })
    expect(endReason('Traceback (most recent call last):\n  File "x.py", line 3\nOSError: [Errno 98] Address already in use')).toEqual({ kind: 'port-taken' })
  })

  it("reads memory, a full disk, the shell's not found, and Node's missing module as its last error", () => {
    expect(endReason('<--- Last few GCs --->\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toEqual({ kind: 'out-of-memory' })
    expect(endReason('Error: ENOSPC: no space left on device, write')).toEqual({ kind: 'disk-full' })
    expect(endReason('tar: out/app.tar: Wrote only 4096 of 10240 bytes: No space left on device')).toEqual({ kind: 'disk-full' })
    expect(endReason('bash: line 1: vitee: command not found')).toEqual({ kind: 'not-found' })
    expect(endReason('zsh: command not found: vitee')).toEqual({ kind: 'not-found' })
    expect(endReason(NODE_NO_MODULE)).toEqual({ kind: 'not-found' })
  })

  it("reads a signal only in the shell's own words and the exit codes of one", () => {
    expect(endReason('building…\nKilled')).toEqual({ kind: 'signal', signal: 'SIGKILL' })
    expect(endReason('bash: line 1: 48121 Killed                  node build.js')).toEqual({ kind: 'signal', signal: 'SIGKILL' })
    expect(endReason('Terminated')).toEqual({ kind: 'signal', signal: 'SIGTERM' })
    expect(endReason('Terminated early by the user')).toBeNull()
    expect(endReason('error: command failed: process terminated by signal SIGSEGV')).toEqual({ kind: 'signal', signal: 'SIGSEGV' })
    expect(endReason('error Command failed with exit code 137')).toEqual({ kind: 'signal', signal: 'SIGKILL' })
    expect(endReason('Process terminated by signal 9')).toEqual({ kind: 'signal', signal: 'SIGKILL' })
  })

  it('reads no signal off an assertion that quotes one', () => {
    expect(endReason("AssertionError: expected 'terminated by signal SIGTERM' to be 'done'")).toBeNull()
    expect(endReason('AssertionError: expected the child to be terminated by signal SIGTERM')).toBeNull()
    expect(endReason("Error: expected 'exited with code 137'")).toBeNull()
    expect(endReason('TypeError: the worker exited with code 143')).toBeNull()
  })

  it('names nothing for a failing test run whose titles name a signal, a port or a full disk', () => {
    const vitest = ` ❯ src/main/server/processGuard.test.ts (22 tests | 1 failed) 40ms
   × the orphan sweep > sends SIGTERM to the tinypool workers 12ms
     → expected [ 'SIGKILL 1000' ] to deeply equal [ 'SIGTERM 1000' ]
 FAIL  src/main/server/ports.test.ts > reports EADDRINUSE: address already in use :::5173
AssertionError: expected 'Killed' to be 'Terminated'
 FAIL  src/main/server/disk.test.ts > says ENOSPC: no space left on device
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  3 failed (3)
      Tests  3 failed | 40 passed (43)
   Start at  17:21:31
   Duration  463ms`
    expect(endReason(vitest)).toBeNull()
  })

  it('names nothing for a compile error that quotes a missing module, nor for output it does not know', () => {
    expect(endReason("src/x.ts(3,20): error TS2307: Cannot find module './gone' or its corresponding type declarations.")).toBeNull()
    expect(endReason('cp: cannot stat /tmp/x: No such file or directory\nerror: build failed')).toBeNull()
    expect(endReason('Tests  3 failed | 4 passed (7)')).toBeNull()
    expect(endReason('')).toBeNull()
  })

  it('reads only the last lines: an old port error above a later failure names nothing', () => {
    const later = ['Error: Port 5173 is in use', 'retrying on 5174', 'ready on 5174', 'compiling', 'compiled', 'error: something else broke'].join('\n')
    expect(endReason(later)).toBeNull()
  })
})
