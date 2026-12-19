import { describe, expect, it } from 'vitest'
import { endReason } from './endWords'

describe('why a thing ended, off its output', () => {
  it('reads a taken port with its number', () => {
    expect(endReason('Error: listen EADDRINUSE: address already in use :::5173\n    at Server.setupListenHandle')).toEqual({ kind: 'port-taken', port: 5173 })
    expect(endReason('error when starting dev server:\nError: Port 5174 is already in use')).toEqual({ kind: 'port-taken', port: 5174 })
    expect(endReason('OSError: [Errno 98] Address already in use')).toEqual({ kind: 'port-taken' })
  })

  it('reads memory, disk, a missing command and a signal; the last line wins', () => {
    expect(endReason('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory')).toEqual({ kind: 'out-of-memory' })
    expect(endReason("Error: ENOSPC: no space left on device, write")).toEqual({ kind: 'disk-full' })
    expect(endReason('bash: vitee: command not found')).toEqual({ kind: 'not-found' })
    expect(endReason('Cannot find module x\n...\nprocess exited with SIGKILL')).toEqual({ kind: 'signal', signal: 'SIGKILL' })
  })

  it('names nothing for output it does not know', () => {
    expect(endReason('Tests  3 failed | 4 passed (7)')).toBeNull()
    expect(endReason('')).toBeNull()
  })
})
