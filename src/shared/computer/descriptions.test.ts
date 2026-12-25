import { describe, expect, it } from 'vitest'
import {
  COMPUTER_SEARCH_HINT,
  FIELD_DESCRIPTION_MAX,
  PER_VERB_DESCRIPTION_MAX,
  SEARCH_HINT_MAX,
  TOOL_DESCRIPTION_MAX,
  TOOLS_LIST_MAX,
  TOOL_SHAPES,
  WORDS_SHAPES,
  hostWords,
  localComputerPlatform,
  toolDescription
} from './descriptions'
import { CONFIRM_KINDS } from './policy'
import { COMPUTER_ACTION_NAMES, NO_INPUT_ACTIONS } from './protocol'
import { COMPUTER_BRIDGE_NOTE, COMPUTER_TOOL_NAMES, ComputerActInputSchema, ComputerBatchInputSchema, computerToolJsonSchema, computerToolSpecs, perVerbTools } from './tools'

type Json = Record<string, unknown>

/** Every property anywhere in a schema, with its path. */
function properties(schema: Json, path = ''): { path: string; schema: Json }[] {
  const out: { path: string; schema: Json }[] = []
  for (const [k, v] of Object.entries((schema.properties ?? {}) as Record<string, Json>)) {
    out.push({ path: `${path}${k}`, schema: v }, ...properties(v, `${path}${k}.`))
  }
  if (schema.items) out.push(...properties(schema.items as Json, `${path}[].`))
  return out
}

describe('the tool descriptions', () => {
  it('give every tool words in both shapes, within the budget', () => {
    for (const shape of WORDS_SHAPES)
      for (const tools of TOOL_SHAPES) {
        for (const name of COMPUTER_TOOL_NAMES) {
          const d = toolDescription(shape, tools, name)
          expect(d.length, `${shape}/${tools} ${name}`).toBeGreaterThan(200)
          expect(d.length, `${shape}/${tools} ${name}`).toBeLessThanOrEqual(TOOL_DESCRIPTION_MAX)
          expect(d).not.toMatch(/\{\w+\}/)
        }
      }
  })

  it('name every action in computer_act and computer_batch', () => {
    for (const shape of WORDS_SHAPES)
      for (const action of COMPUTER_ACTION_NAMES) {
        expect(toolDescription(shape, 'act', 'computer_act'), `${shape} act ${action}`).toMatch(new RegExp(`\\b${action}\\b`))
        expect(toolDescription(shape, 'act', 'computer_batch'), `${shape} batch ${action}`).toMatch(new RegExp(`\\b${action}\\b`))
      }
  })

  it('point the batch at the per-verb tools in that shape', () => {
    expect(toolDescription('anthropic', 'act', 'computer_batch')).toContain("Each step takes computer_act's fields")
    expect(toolDescription('anthropic', 'per-verb', 'computer_batch')).toContain('Each step takes the fields of its own computer_<action> tool')
    expect(toolDescription('anthropic', 'per-verb', 'computer_batch')).not.toContain('computer_act')
  })

  it('keep the search hint short', () => {
    expect(COMPUTER_SEARCH_HINT.length).toBeLessThanOrEqual(SEARCH_HINT_MAX)
  })
})

describe('the tool specs', () => {
  it('list the four tools, or the per-verb set in computer_act’s place', () => {
    for (const shape of WORDS_SHAPES) {
      expect(computerToolSpecs(shape, 'act').map((t) => t.name)).toEqual(['computer_apps', 'computer_observe', 'computer_act', 'computer_batch'])
      const perVerb = computerToolSpecs(shape, 'per-verb').map((t) => t.name)
      expect(perVerb.slice(0, 3)).toEqual(['computer_apps', 'computer_observe', 'computer_batch'])
      expect(perVerb.slice(3)).toEqual(COMPUTER_ACTION_NAMES.map((a) => `computer_${a}`))
    }
    expect(computerToolSpecs('cua', 'act')).toBe(computerToolSpecs('cua', 'act'))
  })

  it('describe every field of every tool, nested ones included, within 200 characters; a batch step only its action', () => {
    for (const shape of WORDS_SHAPES)
      for (const tools of TOOL_SHAPES)
        for (const spec of computerToolSpecs(shape, tools)) {
          const props = properties(computerToolJsonSchema(spec.input))
          expect(props.length).toBeGreaterThanOrEqual(spec.name === 'computer_apps' ? 1 : 3)
          for (const p of props) {
            const d = p.schema.description
            // §27.12: a batch step's fields are computer_act's, described there once
            if (p.path.startsWith('actions.[].') && p.path !== 'actions.[].action') {
              expect(d, `${shape}/${tools} ${spec.name} ${p.path}`).toBeUndefined()
              continue
            }
            expect(typeof d, `${shape}/${tools} ${spec.name} ${p.path}`).toBe('string')
            expect((d as string).length, `${shape} ${spec.name} ${p.path}`).toBeLessThanOrEqual(FIELD_DESCRIPTION_MAX)
          }
        }
  })

  it('carry the cua glosses in the cua fields', () => {
    const act = computerToolJsonSchema(computerToolSpecs('cua', 'act')[2].input) as { properties: Record<string, Json> }
    expect(act.properties.value.description).toContain('setValue')
    expect(act.properties.name.description).toContain('performSecondaryAction')
  })

  it('give confirm the policy’s kinds, on act, batch and every per-verb tool that sends input', () => {
    for (const shape of WORDS_SHAPES) {
      const [, , act, batch] = computerToolSpecs(shape, 'act').map((t) => computerToolJsonSchema(t.input) as { properties: Record<string, Json> })
      for (const s of [act, batch]) {
        const confirm = s.properties.confirm as { properties: Record<string, Json>; required: string[] }
        expect(confirm.properties.kind.enum).toEqual([...CONFIRM_KINDS])
        expect(confirm.required).toEqual(['kind', 'what'])
      }
      for (const spec of perVerbTools(shape)) {
        const action = spec.name.slice('computer_'.length) as (typeof COMPUTER_ACTION_NAMES)[number]
        const props = (computerToolJsonSchema(spec.input) as { properties: Json }).properties as Json
        expect('confirm' in props, spec.name).toBe(!NO_INPUT_ACTIONS.includes(action))
      }
    }
  })

  it('add computer_result last only when asked, in both tool shapes, every name unique', () => {
    for (const shape of WORDS_SHAPES)
      for (const tools of TOOL_SHAPES) {
        const four = computerToolSpecs(shape, tools).map((t) => t.name)
        const bridge = computerToolSpecs(shape, tools, { result: true }).map((t) => t.name)
        expect(four, `${shape}/${tools}`).not.toContain('computer_result')
        expect(bridge, `${shape}/${tools}`).toEqual([...four, 'computer_result'])
        expect(new Set(bridge).size, `${shape}/${tools}`).toBe(bridge.length)
      }
    expect(computerToolSpecs('cua', 'act', { result: true })).toBe(computerToolSpecs('cua', 'act', { result: true }))
    expect(computerToolSpecs('cua', 'act', { result: false })).toBe(computerToolSpecs('cua', 'act'))
  })

  it('stay within the tools/list budget the bridge pays on every Mac thread, computer_result included, local and remote', () => {
    for (const shape of WORDS_SHAPES) {
      const list = computerToolSpecs(shape, 'act', { result: true }).map((t) => ({ name: t.name, description: t.description, inputSchema: computerToolJsonSchema(t.input) }))
      expect(list).toHaveLength(5)
      expect(JSON.stringify(list).length, shape).toBeLessThanOrEqual(TOOLS_LIST_MAX)
      // a box thread's listing: the remote-Mac note rides on computer_apps alone (mcp.ts, §27.12)
      const remote = list.map((t) => (t.name === 'computer_apps' ? { ...t, description: t.description + COMPUTER_BRIDGE_NOTE } : t))
      expect(JSON.stringify(remote).length, `${shape} remote`).toBeLessThanOrEqual(TOOLS_LIST_MAX)
      for (const t of list) {
        expect(t.inputSchema.oneOf).toBeUndefined()
        expect(t.inputSchema.anyOf).toBeUndefined()
      }
    }
  })

  it('keep each per-verb description within 400 characters, with the shared tail', () => {
    for (const shape of WORDS_SHAPES)
      for (const spec of perVerbTools(shape)) {
        expect(spec.description.length, spec.name).toBeLessThanOrEqual(PER_VERB_DESCRIPTION_MAX)
        expect(spec.description).toContain('your next read')
      }
    expect(perVerbTools('cua').find((t) => t.name === 'computer_set_value')!.description).toContain('setValue')
  })
})

describe('the confirm flag on the inputs', () => {
  it('rides act and batch, and is checked', () => {
    const confirm = { kind: 'send', what: 'Reply to Ana' }
    expect(ComputerActInputSchema.parse({ app: 'Mail', action: 'left_click', element: 4, confirm }).confirm).toEqual(confirm)
    expect(ComputerBatchInputSchema.parse({ app: 'Mail', actions: [{ action: 'key', text: 'Return' }], confirm }).confirm).toEqual(confirm)
    expect(ComputerActInputSchema.safeParse({ app: 'Mail', action: 'left_click', element: 4, confirm: { kind: 'password', what: 'x' } }).success).toBe(false)
  })

})

describe("a Windows PC's words (§29.5)", () => {
  const MAC_WORDS = /\bMac\b|\bDock\b|\bSpaces?\b|bundle id/
  it('every tool, field and per-verb description names the PC, its taskbar and its desktops', () => {
    for (const shape of WORDS_SHAPES)
      for (const tools of TOOL_SHAPES) {
        const specs = computerToolSpecs(shape, tools, { platform: 'windows', result: true })
        const json = JSON.stringify(specs.map((t) => ({ d: t.description, s: computerToolJsonSchema(t.input) })))
        expect(json, `${shape}/${tools}`).not.toMatch(MAC_WORDS)
        const apps = specs.find((t) => t.name === 'computer_apps')!.description
        expect(apps).toContain("the PC's running apps")
        expect(apps).toMatch(/exe names?/)
      }
    expect(hostWords(COMPUTER_SEARCH_HINT, 'windows')).toBe('computer use on the PC: read app windows, click, type and scroll in them')
  })
  it("keep the Mac's words exactly as they were", () => {
    for (const shape of WORDS_SHAPES)
      for (const tools of TOOL_SHAPES) expect(computerToolSpecs(shape, tools, { platform: 'mac' })).toBe(computerToolSpecs(shape, tools))
    expect(computerToolSpecs('anthropic', 'act')[0].description).toContain("the Mac's running apps")
    expect(hostWords('the Mac in the Dock', 'mac')).toBe('the Mac in the Dock')
    expect(perVerbTools('anthropic', 'windows').find((t) => t.name === 'computer_perform')!.description).toContain('out of the taskbar too')
  })
  it('know the local platform', () => {
    expect(localComputerPlatform('win32')).toBe('windows')
    expect(localComputerPlatform('darwin')).toBe('mac')
    expect(localComputerPlatform('linux')).toBe('mac')
  })
})
