import { mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Attachment } from '@shared/events'
import {
  AGY_MAX_IMAGE_BYTES,
  AGY_NO_CAPACITY,
  AGY_REQUEST_REFUSED,
  AGY_SIGNED_OUT,
  agyToolName,
  configOptionsOf,
  editsAllow,
  eventsOfUpdate,
  isSchemaRead,
  isSessionLost,
  isSubagentCall,
  isSignInLink,
  isSignedOut,
  limitWindowOf,
  newUpdateState,
  optionFor,
  permissionOf,
  promptBlocks,
  promptUsage,
  readHandshake,
  redact,
  resetOf,
  sessionParams,
  turnFailure
} from './antigravityProtocol'
import { JsonRpcError } from './jsonRpc'

const fixture = (name: string): Array<{ dir: string; frame: { result?: unknown; error?: { code: number; message: string } } }> =>
  readFileSync(join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity', name), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))

const NOW = Date.UTC(2026, 11, 8, 9, 0, 0)

describe('the recorded handshake of agy 1.5.26', () => {
  const recorded = fixture('1.5.26/signed-out.jsonl')

  it('is protocol 1 with resume, load, images, embedded context, HTTP MCP and the system-prompt append', () => {
    expect(readHandshake(recorded[1].frame.result)).toMatchObject({ protocol: 1, agentVersion: '1.5.26', resume: true, load: true, image: true, embeddedContext: true, httpMcp: true, systemPromptAppend: true })
  })

  it('the signed-in transcripts open with that same answer, byte for byte', () => {
    expect(fixture('1.5.26/open.jsonl')[1]).toEqual(recorded[1])
  })

  it('its signed-out answers read as signed out: -32603 "No browser" on authenticate, -32000 on the session call', () => {
    const errors = recorded.flatMap((l) => (l.frame.error ? [new JsonRpcError(l.frame.error.message, l.frame.error.code)] : []))
    expect(errors.map((e) => [e.code, e.message.slice(0, 31)])).toEqual([
      [-32603, 'No browser is available here (t'],
      [-32000, 'Authentication required']
    ])
    expect(errors.every(isSignedOut)).toBe(true)
    // With a display and no SSH, 1.5.26 tried a browser and said this instead.
    expect(isSignedOut(new JsonRpcError('Couldn\'t sign in: couldn\'t open a web browser: exec: "xdg-open": executable file not found in $PATH.', -32603))).toBe(true)
    expect(isSignedOut(new JsonRpcError('Internal error', -32603))).toBe(false)
    expect(isSignedOut(new Error('Authentication required'))).toBe(false)
  })
})

describe('session params', () => {
  const shake = readHandshake(fixture('1.5.26/signed-out.jsonl')[1].frame.result)
  const server = { type: 'http' as const, name: 'docket', url: 'http://127.0.0.1:1/mcp', headers: [] }

  it('carry the MCP servers and the append only where the handshake offers them', () => {
    expect(sessionParams({ cwd: '/w', mcpServers: [server], systemPromptAppend: ' rules ' }, shake, 'sid')).toEqual({ sessionId: 'sid', cwd: '/w', mcpServers: [server], _meta: { antigravity: { systemPrompt: { append: 'rules' } } } })
    expect(sessionParams({ cwd: '/w', mcpServers: [server], systemPromptAppend: 'rules' }, { ...shake, httpMcp: false, systemPromptAppend: false })).toEqual({ cwd: '/w', mcpServers: [] })
    expect(sessionParams({ cwd: '/w', mcpServers: [] }, shake)).toEqual({ cwd: '/w', mcpServers: [] })
  })

  it('config options: flat and grouped selects, the rest left out', () => {
    expect(
      configOptionsOf([
        { id: 'model', type: 'select', category: 'model', currentValue: 'a', options: [{ group: 'g', name: 'Gemini', options: [{ value: 'a', name: 'A' }] }, { value: 'b' }] },
        { id: 'fast', type: 'boolean', currentValue: true }
      ])
    ).toEqual([
      { id: 'model', category: 'model', current: 'a', choices: [
        { value: 'a', name: 'A' },
        { value: 'b', name: 'b' }
      ] }
    ])
  })
})

describe('prompt blocks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-blocks-'))
  const file = (name: string, body: string | Buffer): string => {
    const path = join(dir, name)
    writeFileSync(path, body)
    return path
  }
  const caps = { image: true, embeddedContext: true }
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const att = (path: string, kind: Attachment['kind'], mime?: string): Attachment => ({ path, name: path.split('/').pop()!, kind, ...(mime ? { mime } : {}) })

  it('an image goes inline, a text file embedded, a PDF and everything else as a link', async () => {
    const image = file('shot.png', png)
    const notes = file('notes.md', '# Notes\n')
    const pdf = file('paper.pdf', '%PDF-1.7')
    const zip = file('bundle.zip', Buffer.from([0x50, 0x4b, 3, 4]))
    const blocks = await promptBlocks('look', [att(image, 'image'), att(notes, 'file', 'text/markdown'), att(pdf, 'file', 'application/pdf'), att(zip, 'file')], caps)
    expect(blocks).toEqual([
      { type: 'text', text: 'look' },
      { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
      { type: 'resource', resource: { uri: pathToFileURL(notes).href, mimeType: 'text/markdown', text: '# Notes\n' } },
      { type: 'resource_link', uri: pathToFileURL(pdf).href, name: 'paper.pdf', mimeType: 'application/pdf', size: 8 },
      { type: 'resource_link', uri: pathToFileURL(zip).href, name: 'bundle.zip', size: 4 }
    ])
  })

  it('an image over 10 MiB, a kind agy does not take, binary under a text name and a missing file are links, never a failed send', async () => {
    const big = file('big.png', png)
    truncateSync(big, AGY_MAX_IMAGE_BYTES + 1)
    const gif = file('anim.gif', 'GIF89a')
    const binary = file('data.txt', Buffer.from([0x66, 0x00, 0xff, 0xfe]))
    const blocks = await promptBlocks('', [att(big, 'image'), att(gif, 'image', 'image/gif'), att(binary, 'file'), att(join(dir, 'gone.md'), 'file')], caps)
    expect(blocks.map((b) => b.type)).toEqual(['resource_link', 'resource_link', 'resource_link', 'resource_link'])
    expect(blocks[0]).toMatchObject({ size: AGY_MAX_IMAGE_BYTES + 1, mimeType: 'image/png' })
    expect(blocks[3]).toEqual({ type: 'resource_link', uri: pathToFileURL(join(dir, 'gone.md')).href, name: 'gone.md' })
  })

  it('an agy that takes no images or embedded context gets links', async () => {
    const blocks = await promptBlocks('x', [att(file('a.png', png), 'image'), att(file('a.md', 'hi'), 'file')], { image: false, embeddedContext: false })
    expect(blocks.map((b) => b.type)).toEqual(['text', 'resource_link', 'resource_link'])
  })
})

describe('session updates', () => {
  const update = (u: Record<string, unknown>, sessionId = 's1') => ({ sessionId, update: u })

  it("another session's update (a subagent's) is dropped", () => {
    const state = newUpdateState()
    const chunk = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }
    expect(eventsOfUpdate(update(chunk, 'child'), state, 's1').events).toEqual([])
    expect(eventsOfUpdate(update(chunk), state, 's1').events).toEqual([{ type: 'message.delta', text: 'hi' }])
  })

  it("a call of agy's own subagent, on the thread's session id but led by the subagent's conversation id, makes no row and holds no turn open", () => {
    const state = newUpdateState()
    const sub = { sessionUpdate: 'tool_call', toolCallId: '40cc6ad1-4b12-4593-8ce0-bf090ef73283:call_5141248179619091577', kind: 'execute', status: 'pending', title: 'echo sub-capture', rawInput: { CommandLine: 'echo sub-capture' } }
    expect(eventsOfUpdate(update(sub), state, 's1').events).toEqual([])
    expect(state.openTools.size).toBe(0)
    expect(eventsOfUpdate(update({ ...sub, toolCallId: 'call_5141248179619091577' }), state, 's1').events).toHaveLength(1)
    expect(isSubagentCall('call_1')).toBe(false)
    expect(isSubagentCall('interaction_1')).toBe(false)
    expect(isSubagentCall(undefined)).toBe(false)
  })

  it("a subagent's ask is marked so the driver refuses it with no card", () => {
    const ask = (toolCallId: string) => permissionOf({ sessionId: 's1', toolCall: { toolCallId, kind: 'execute', rawInput: { CommandLine: 'ls' } }, options: [] })
    expect(ask('40cc6ad1-4b12-4593-8ce0-bf090ef73283:call_1').subagent).toBe(true)
    expect(ask('call_1').subagent).toBe(false)
  })

  it('a usage_update is the context reading and the end of a reply', () => {
    const state = newUpdateState()
    expect(eventsOfUpdate(update({ sessionUpdate: 'usage_update', used: 100, size: 1000 }), state)).toEqual({ events: [{ type: 'context', used: 100, window: 1000 }], replyEnded: true })
    expect(state.contextTokens).toBe(100)
  })

  it('a tool is open from its first frame to an ended status; an ACP plan update is the plan', () => {
    const state = newUpdateState()
    eventsOfUpdate(update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Running npm test', kind: 'execute', status: 'in_progress', rawInput: { CommandLine: 'npm test' } }), state)
    expect([...state.openTools]).toEqual(['t1'])
    const done = eventsOfUpdate(update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: '1 failed' } }] }), state)
    expect(done.events).toEqual([{ type: 'tool.updated', callId: 't1', status: 'failed', detail: '1 failed' }])
    expect(state.openTools.size).toBe(0)
    expect(eventsOfUpdate(update({ sessionUpdate: 'plan', entries: [{ content: 'One', status: 'completed' }, { content: 'Two', status: 'pending' }] }), state).events).toEqual([
      { type: 'plan', text: '[x] One\n[ ] Two', items: [{ name: 'One', status: 'completed' }, { name: 'Two', status: 'pending' }] }
    ])
  })

  it("agy's own checklist (update_steps) carries its steps as items, done and cancelled counted completed", () => {
    const state = newUpdateState()
    const events = eventsOfUpdate(
      update({
        sessionUpdate: 'tool_call',
        toolCallId: 'tc-steps-1',
        title: 'Run update_steps',
        kind: 'other',
        status: 'in_progress',
        rawInput: { steps: [{ title: 'One', status: 'done' }, { title: 'Two', status: 'in_progress' }, { title: 'Three', status: 'cancelled' }, { title: 'Four', status: 'pending' }] }
      }),
      state
    ).events
    expect(events).toEqual([
      {
        type: 'plan',
        text: '[x] One\n[…] Two\n[-] Three\n[ ] Four',
        items: [
          { name: 'One', status: 'completed' },
          { name: 'Two', status: 'in_progress' },
          { name: 'Three', status: 'completed' },
          { name: 'Four', status: 'pending' }
        ]
      }
    ])
    // agy repeats the steps on the call's closing frame (live, 1.5.26): a repeat makes no second row.
    expect(
      eventsOfUpdate(
        update({
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-steps-1',
          status: 'completed',
          rawInput: { steps: [{ title: 'One', status: 'done' }, { title: 'Two', status: 'in_progress' }, { title: 'Three', status: 'cancelled' }, { title: 'Four', status: 'pending' }] }
        }),
        state
      ).events
    ).toEqual([])
    // An ended frame with no steps repeats nothing either.
    expect(eventsOfUpdate(update({ sessionUpdate: 'tool_call', toolCallId: 'tc-steps-2', title: 'Run update_steps', kind: 'other', status: 'completed' }), state).events).toEqual([])
    // A changed list is a new row; the same words again over ACP `plan` are not.
    const moved = [{ content: 'One', status: 'completed' }, { content: 'Two', status: 'completed' }, { content: 'Three', status: 'cancelled' }, { content: 'Four', status: 'completed' }]
    expect(eventsOfUpdate(update({ sessionUpdate: 'plan', entries: moved }), state).events).toHaveLength(1)
    expect(eventsOfUpdate(update({ sessionUpdate: 'plan', entries: moved }), state).events).toEqual([])
  })

  it("the app's board-faced tools are named bare, as codex names them, so the todo fold reads agy's calls", () => {
    const input = (tool: string) => ({ ServerName: 'app', ToolName: tool, plan: [] })
    expect(agyToolName({ kind: 'execute', input: input('update_plan') })).toBe('update_plan')
    expect(agyToolName({ kind: 'execute', input: input('html_render') })).toBe('html_render')
    expect(agyToolName({ kind: 'execute', input: input('post_status') })).toBe('mcp__app__post_status')
    expect(agyToolName({ kind: 'execute', input: { ServerName: 'probe', ToolName: 'update_plan' } })).toBe('mcp__probe__update_plan')
  })

  it('names a tool from its title when the kind says nothing', () => {
    expect(agyToolName({ title: 'Run mcp_docket_app_list_threads?', kind: 'other' })).toBe('mcp_docket_app_list_threads')
    expect(agyToolName({ title: 'Running client_view_file' })).toBe('client_view_file')
    expect(agyToolName({ title: 'MCP Tool note_decision', kind: 'other' })).toBe('note_decision')
    expect(agyToolName({ title: 'Running ls', kind: 'execute' })).toBeUndefined()
    expect(agyToolName({ title: 'Edit README.md' })).toBeUndefined()
  })
})

// The live edit turn and failing command (agy 1.5.26, 2026-12-10): each frame as the driver reads it.
type Step = { dir: string; frame: { method?: string; params?: unknown } }
type ToolEvent = { callId: string; title?: string; kind?: string; status?: string; detail?: string; preview?: Record<string, unknown>; input?: Record<string, unknown> }
const played = (name: string): { tools: ToolEvent[]; asks: ReturnType<typeof permissionOf>[] } => {
  const state = newUpdateState()
  const steps = fixture(name) as Step[]
  const tools = steps.filter((s) => s.dir === 'agent' && s.frame.method === 'session/update').flatMap((s) => eventsOfUpdate(s.frame.params, state).events.filter((e) => e.type === 'tool.started' || e.type === 'tool.updated'))
  const asks = steps.filter((s) => s.dir === 'agent' && s.frame.method === 'session/request_permission').map((s) => permissionOf(s.frame.params))
  return { tools: tools as unknown as ToolEvent[], asks }
}
const lastOf = (tools: ToolEvent[], callId: string): ToolEvent => tools.filter((t) => t.callId === callId).at(-1)!

describe("agy's calls under Claude's keys (recorded live, turn-edit.jsonl)", () => {
  const { tools, asks } = played('1.5.26/turn-edit.jsonl')

  it('a replace is an Edit: file_path, old_string, new_string, agy keys kept, the closing diff its preview', () => {
    const end = lastOf(tools, 'call_3670615998818617005')
    expect(end.input).toMatchObject({ file_path: '/work/notes.txt', old_string: 'beta', new_string: 'BETA', Path: '/work/notes.txt', Target: 'beta' })
    expect(agyToolName({ kind: end.kind, title: end.title, input: end.input })).toBeUndefined()
    expect(end.preview).toMatchObject({ kind: 'write', path: '/work/notes.txt', additions: 1, deletions: 1 })
    expect(end.status).toBe('completed')
  })

  it('a list of edits is a MultiEdit with edits of old_string and new_string', () => {
    const end = lastOf(tools, 'call_3670615998818617116')
    expect(end.input).toMatchObject({ file_path: '/work/list.txt', edits: [{ old_string: 'one', new_string: 'ONE' }, { old_string: 'three', new_string: 'THREE' }] })
    expect(agyToolName({ kind: end.kind, input: end.input })).toBe('MultiEdit')
    expect(end.preview).toMatchObject({ additions: 2, deletions: 2 })
  })

  it('a new file is a Write whose result says Created, since its closing diff has no oldText', () => {
    const end = lastOf(tools, 'call_3670615998818617227')
    expect(end.input).toMatchObject({ file_path: '/work/new.txt', content: 'hello\n' })
    expect(agyToolName({ kind: end.kind, input: end.input })).toBe('Write')
    expect(end.detail).toBe('File created successfully at: /work/new.txt')
  })

  it('an append is an Edit that adds at the end, never a whole-file Write', () => {
    const end = lastOf(tools, 'call_12807768236138360798')
    expect(end.input).toMatchObject({ file_path: '/work/notes.txt', old_string: '', new_string: 'delta\n', Append: true })
    expect(end.input).not.toHaveProperty('content')
    expect(agyToolName({ kind: end.kind, input: end.input })).toBeUndefined()
    expect(end.preview).toMatchObject({ additions: 1, deletions: 0 })
    expect(end.detail).toBeUndefined()
  })

  it('a command that exits 2 ends failed, its output bare (no header, LF), its toolSummary the description', () => {
    const end = lastOf(tools, 'call_866060438170206941')
    expect(end.status).toBe('failed')
    expect(end.detail).toBe("ls: cannot access '/no-such-capture-dir': No such file or directory")
    expect(end.input).toMatchObject({ command: 'ls /no-such-capture-dir', description: 'List nonexistent directory' })
  })

  it("an edit's or a command's ask carries no title, so the card says its own verb", () => {
    expect(asks.map((a) => [a.kind, a.title])).toEqual([['edit', undefined], ['edit', undefined], ['edit', undefined], ['edit', undefined], ['execute', undefined]])
    expect(asks[4].input).toMatchObject({ command: 'ls /no-such-capture-dir' })
    expect(asks[1].input).toMatchObject({ file_path: '/work/list.txt' })
  })
})

describe("agy's calls under Claude's keys", () => {
  const frame = (update: Record<string, unknown>) => ({ sessionId: 's', update: { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', ...update } })
  const one = (update: Record<string, unknown>) => eventsOfUpdate(frame(update), newUpdateState()).events[0] as ToolEvent | undefined

  it("reads the exit code from agy's header when rawOutput has none, and cuts Duration with it; exit 0 stays completed", () => {
    const failed = one({ kind: 'execute', status: 'completed', rawInput: { CommandLine: 'make' }, rawOutput: { output: 'Duration: 1m14s\nCommand exited with code 1.\n\nCommand output:\nboom\r\n' } })
    expect(failed).toMatchObject({ status: 'failed', detail: 'boom' })
    const ok = one({ kind: 'execute', status: 'completed', rawInput: { CommandLine: 'ls' }, content: [{ type: 'content', content: { type: 'text', text: 'Command exited with code 0.\n\nCommand output:\na\r\nb\r\n' } }] })
    expect(ok).toMatchObject({ status: 'completed', detail: 'a\nb' })
    expect(one({ kind: 'execute', status: 'completed', rawInput: { CommandLine: 'x' }, rawOutput: { output: 'nope', exitCode: 127 } })?.status).toBe('failed')
  })

  it("a read's StartLine and EndLine are offset and limit, and a long read keeps the file's head; a command keeps its tail", () => {
    const long = `${'a'.repeat(9_000)}END`
    const read = one({ kind: 'read', status: 'completed', rawInput: { Path: '/work/big.ts', StartLine: 400, EndLine: 560 }, content: [{ type: 'content', content: { type: 'text', text: `HEAD${long}` } }] })
    expect(read?.input).toMatchObject({ file_path: '/work/big.ts', offset: 400, limit: 161 })
    expect(read?.detail?.startsWith('HEAD')).toBe(true)
    const cmd = one({ kind: 'execute', status: 'completed', rawInput: { CommandLine: 'cat big' }, rawOutput: { output: `HEAD${long}`, exit_code: 0 } })
    expect(cmd?.detail?.endsWith('END')).toBe(true)
  })

  it("a whole-file write over a file that was there says so, so the row reads Edited", () => {
    const end = one({ kind: 'edit', status: 'completed', rawInput: { Path: '/work/a.txt', Content: 'new\n', Overwrite: true }, content: [{ type: 'diff', path: '/work/a.txt', oldText: 'old\n', newText: 'new\n' }] })
    expect(end?.detail).toBe('The file /work/a.txt has been overwritten.')
  })

  it("agy's read of an app tool's schema file makes no row; a read that only looks like one does", () => {
    expect(one({ kind: 'read', status: 'completed', rawInput: { Path: '/profile/antigravity-acp/mcp/app/update_plan.json' } })).toBeUndefined()
    expect(isSchemaRead({ file_path: '/work/antigravity-acp/mcp/README.md' })).toBe(false)
    expect(isSchemaRead({ file_path: '/work/my-antigravity-acp/mcp/app/x.json' })).toBe(false)
    expect(one({ kind: 'read', status: 'completed', rawInput: { Path: '/work/notes/antigravity-acp-mcp.json' } })).toBeDefined()
    // A command is never dropped, whatever it names.
    expect(one({ kind: 'execute', status: 'completed', rawInput: { CommandLine: 'cat /profile/antigravity-acp/mcp/app/x.json' } })).toBeDefined()
  })

  it("the recorded lazy MCP turn's schema read makes no row", () => {
    const { tools } = played('1.5.26/turn-mcp.jsonl')
    expect(tools.some((t) => t.kind === 'read')).toBe(false)
    expect(tools.some((t) => t.input?.ToolName === 'echo_back')).toBe(true)
  })

  it('a Delete keeps its path as file_path', () => {
    expect(one({ kind: 'delete', status: 'completed', rawInput: { Path: '/work/gone.ts' } })?.input).toMatchObject({ file_path: '/work/gone.ts' })
  })
})

describe('asks', () => {
  const params = fixture('1.5.26/turn-question.jsonl').find((l) => (l.frame as { method?: string } | undefined)?.method === 'session/request_permission')!.frame as { params: unknown }

  it("agy's own question comes through the permission method and is no approval", () => {
    expect(permissionOf(params.params)).toMatchObject({ callId: 'interaction_1', title: 'Tabs or spaces?', question: true, options: [{ optionId: 'opt_tabs', name: 'Tabs' }, { optionId: 'opt_spaces', name: 'Spaces' }] })
  })

  it('Allow takes the once option, Deny the reject one; none offered is null', () => {
    const options = [
      { optionId: 'always', name: 'Always', kind: 'allow_always' },
      { optionId: 'once', name: 'Once', kind: 'allow_once' },
      { optionId: 'no', name: 'No', kind: 'reject_once' }
    ]
    expect(optionFor(true, options)).toBe('once')
    expect(optionFor(false, options)).toBe('no')
    expect(optionFor(true, options.slice(0, 1))).toBe('always')
    expect(optionFor(false, options.slice(0, 2))).toBeNull()
  })

  it('Auto-accept edits answers what touches files and asks for a command, a fetch and anything unnamed', () => {
    expect(['edit', 'read', 'search', 'delete', 'move'].map((k) => editsAllow('edits', k))).toEqual([true, true, true, true, true])
    expect(['execute', 'fetch', 'other', undefined].map((k) => editsAllow('edits', k))).toEqual([false, false, false, false])
    // Supervised asks for all of it; Full access is the registry's to decide, never answered here.
    expect([editsAllow('safe', 'edit'), editsAllow('auto', 'edit')]).toEqual([false, false])
  })
})

describe("a turn's end", () => {
  it('a finished turn with no error step is no failure', () => {
    expect(turnFailure('end_turn', null, NOW)).toBeNull()
    expect(turnFailure('max_tokens', null, NOW)).toBeNull()
  })

  it('a spent quota, as agy logs Google\'s answer: the window from the reset, the reset from its timestamp', () => {
    const text = 'Error 429, Message: You have exhausted your capacity on this model. Your quota will reset after 3h59m58s., Status: RESOURCE_EXHAUSTED, Details: [map[@type:type.googleapis.com/google.rpc.ErrorInfo domain:cloudcode-pa.googleapis.com metadata:map[model:gemini-4-carbon quotaResetDelay:3h59m58.5s quotaResetTimeStamp:2026-12-08T13:00:00Z] reason:QUOTA_EXHAUSTED]]'
    expect(turnFailure('end_turn', text, NOW)).toEqual({ kind: 'limit', window: '5h', resetsAt: Date.UTC(2026, 11, 8, 13, 0, 0), message: 'You have exhausted your capacity on this model. Your quota will reset after 3h59m58s.' })
  })

  it('the weekly limit, by name or by a reset days away', () => {
    expect(turnFailure('refusal', 'Weekly usage limit reached. Resets in 3 days.', NOW)).toMatchObject({ kind: 'limit', window: 'weekly', resetsAt: NOW + 3 * 86_400_000 })
    expect(turnFailure('end_turn', 'RESOURCE_EXHAUSTED (code 429): Quota exceeded. {"reason": "QUOTA_EXHAUSTED", "quotaResetDelay": "70h0m0s"}', NOW)).toMatchObject({ kind: 'limit', window: 'weekly', resetsAt: NOW + 70 * 3_600_000 })
  })

  it('the typed refusal alone is still a limit: the 5-hour window, no reset time', () => {
    expect(turnFailure('refusal', null, NOW)).toEqual({ kind: 'limit', window: '5h', resetsAt: null, message: 'Antigravity: 5-hour usage limit reached' })
  })

  it('a 503 is no capacity, a 401 is signed out, a plain 429 is the limiter that lifts by itself, anything else keeps its words', () => {
    expect(turnFailure('end_turn', 'UNAVAILABLE (code 503): No capacity available for model gemini-4-carbon on the server', NOW)).toEqual({ kind: 'capacity', message: `${AGY_NO_CAPACITY} (503): No capacity available for model gemini-4-carbon on the server` })
    expect(turnFailure('end_turn', 'Error 401, Message: Request had invalid authentication credentials., Status: UNAUTHENTICATED', NOW)).toEqual({ kind: 'signed-out', message: `${AGY_SIGNED_OUT}: Request had invalid authentication credentials.` })
    expect(turnFailure('end_turn', 'Error 429, Message: Too many requests, Status: RESOURCE_EXHAUSTED, Details: [retryDelay:12s]', NOW)).toEqual({ kind: 'limit', window: 'transient', resetsAt: NOW + 12_000, message: 'Antigravity rate limit (429): Too many requests' })
    expect(turnFailure('end_turn', 'Error 400, Message: Invalid argument: tool schema, Status: INVALID_ARGUMENT', NOW)).toEqual({ kind: 'refused', message: `${AGY_REQUEST_REFUSED} (400): Invalid argument: tool schema` })
    expect(turnFailure(undefined, 'Internal error: stream closed\nat goroutine', NOW)).toEqual({ kind: 'error', message: 'Antigravity: Internal error: stream closed' })
  })

  it("Google's mid-stream 400 is a refused request, its words cut where agy's protobuf bytes begin; a window too small keeps its words", () => {
    // The error step's text as the box's session logs held it on 2026-12-10 (TextDecoder's reading of the payload).
    const step = '(Agent execution terminated due to error.\u0012BINVALID_ARGUMENT (code 400): Request contains an invalid argument.\u001a\ufffd\u0001HTTP 400\nSherlog: \n{\n  "error": {\n    "code": 400'
    expect(turnFailure('end_turn', step, NOW)).toEqual({ kind: 'refused', message: `${AGY_REQUEST_REFUSED} (400): Request contains an invalid argument.` })
    const tooLong = 'INVALID_ARGUMENT (code 400): The input token count (1052113) exceeds the maximum number of tokens allowed (1048576).'
    expect(turnFailure('end_turn', tooLong, NOW)).toEqual({ kind: 'error', message: 'Antigravity: The input token count (1052113) exceeds the maximum number of tokens allowed (1048576). (400)' })
  })

  it('reads a reset from a timestamp, a Go duration, or words in days', () => {
    expect(resetOf('quotaResetTimeStamp: 2026-12-09T00:00:00Z', NOW)).toBe(Date.UTC(2026, 11, 9))
    expect(resetOf('"quotaResetDelay": "4m42s"', NOW)).toBe(NOW + 282_000)
    expect(resetOf('Resets in 2 days.', NOW)).toBe(NOW + 2 * 86_400_000)
    expect(resetOf('Resets in 1h30m', NOW)).toBe(NOW + 90 * 60_000)
    expect(resetOf('no reset here', NOW)).toBeNull()
    expect(limitWindowOf('usage limit reached', NOW + 5 * 3_600_000, NOW)).toBe('5h')
    expect(limitWindowOf('usage limit reached', NOW + 30 * 3_600_000, NOW)).toBe('weekly')
  })

  it("counts a prompt's tokens with the cached reads agy leaves out of its input", () => {
    expect(promptUsage({ stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 50, cachedReadTokens: 400, thoughtTokens: 30 } })).toEqual({ inputTokens: 1400, outputTokens: 50 })
    expect(promptUsage({ stopReason: 'end_turn' })).toBeNull()
  })
})

describe('what never reaches a row', () => {
  it("anything shaped like a Google token, or a sign-in link's secret parts, is cut from agy's words", () => {
    const line = 'refresh failed for ya29.a0AfH6SMBx-secret_part token 1//0gAbCdEfGhIjKlMnOpQrStUv at https://accounts.google.com/o/oauth2/auth?client_id=x&code=4/0Abc&state=xyz'
    const out = redact(line)
    expect(out).not.toMatch(/ya29\.a0|1\/\/0gAb|4\/0Abc|state=xyz/)
    expect(out).toContain('code=[redacted]')
  })

  it('knows a sign-in link line and a lost session', () => {
    expect(isSignInLink('Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/auth?x=1')).toBe(true)
    expect(isSignInLink('Open this link in a browser to log in with Google:')).toBe(true)
    expect(isSignInLink('{"jsonrpc":"2.0"}')).toBe(false)
    expect(isSessionLost(new JsonRpcError('Session not found: abc', -32002))).toBe(true)
    expect(isSessionLost(new JsonRpcError('Authentication required', -32000))).toBe(false)
  })
})
