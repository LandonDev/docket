import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { REASONING_LEVELS, type ModelInfo, type Reasoning } from '@shared/catalog'
import { version as appVersion } from '../../../../../package.json'
import { agyAcpArgs, agyEnv, profileDir, profileSlots } from '../../antigravityProfiles'
import { guardInstanceEnv } from '../../processGuard'
import { harnessEnv, resolveAgyBinary } from '../binaries'
import { startAgyEngine, type AgyEngine } from './antigravityEngine'
import { AGY_SIGNED_OUT, modelOption, thoughtOption } from './antigravityProtocol'

/**
 * Claude and GPT models agy offers through Google stay out of every picker
 * while this is false: whether Docket runs another lab's model on his Google
 * account is Landon's call (docs/agents/antigravity.md "Models"). The probe
 * still records them (`antigravityForeignModels`).
 */
export const AGY_FOREIGN_MODELS_SHOWN = false

/** A model another lab makes, by its id or agy's name for it. */
export const isForeignModel = (id: string, name = ''): boolean => /claude|anthropic|gpt|openai/i.test(`${id} ${name}`)

/** One model as the probe saw it: agy's id and name, its thinking levels and where they stood when it was chosen. */
export interface AgyModelRead {
  id: string
  name: string
  levels: string[]
  current: string | null
}

const onLadder = (level: string): level is Reasoning => (REASONING_LEVELS as readonly string[]).includes(level)

/** The catalog's rows from the probe's reads: levels on the shared ladder, lowest first; the default is the level agy chose for the model. */
export function agyModels(reads: readonly AgyModelRead[], current: string | null, showForeign = AGY_FOREIGN_MODELS_SHOWN): { models: ModelInfo[]; defaultModel: string; foreign: string[] } {
  const foreign = reads.filter((r) => isForeignModel(r.id, r.name)).map((r) => r.id)
  const models = reads
    .filter((r) => showForeign || !foreign.includes(r.id))
    .map((r) => {
      const reasoning = REASONING_LEVELS.filter((l) => r.levels.includes(l))
      return { id: r.id, label: r.name, reasoning, ...(r.current && onLadder(r.current) && reasoning.includes(r.current) ? { defaultReasoning: r.current } : {}) }
    })
  const defaultModel = models.find((m) => m.id === current)?.id ?? models[0]?.id ?? ''
  return { models, defaultModel, foreign }
}

/**
 * Every model of an open session with its thinking levels. agy reports the
 * levels of the current model alone, so each is chosen once (as T3 Code
 * does), then the first model again so the profile keeps its pick.
 */
export async function readModels(engine: AgyEngine): Promise<{ reads: AgyModelRead[]; current: string | null }> {
  const picker = modelOption(engine.state.options)
  if (!picker) return { reads: [], current: null }
  const current = picker.current
  const reads: AgyModelRead[] = []
  for (const choice of picker.choices) {
    await engine.select(choice.value)
    const levels = thoughtOption(engine.state.options)
    reads.push({ id: choice.value, name: choice.name, levels: levels?.choices.map((c) => c.value) ?? [], current: levels?.current ?? null })
  }
  if (current && modelOption(engine.state.options)?.current !== current) await engine.select(current)
  return { reads, current }
}

/** What each account's agy offered at its last probe, by slot: G11's per-account pickers read it. */
const bySlot = new Map<string, { models: ModelInfo[]; defaultModel: string; foreign: string[] }>()

export const antigravityCatalogOf = (slot: string): ModelInfo[] | null => bySlot.get(slot)?.models ?? null
/** The Claude and GPT ids any account's agy offered, hidden or not. */
export const antigravityForeignModels = (): string[] => [...new Set([...bySlot.values()].flatMap((c) => c.foreign))]

/** One account's models, from a throwaway session in its profile. */
async function probeSlot(slot: string, binary: string): Promise<{ reads: AgyModelRead[]; current: string | null }> {
  const dir = profileDir(slot)
  const cwd = join(dir, 'catalog-probe')
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const engine = await startAgyEngine({
    threadId: `agy-catalog-${slot}`,
    cwd,
    binary,
    args: agyAcpArgs(dir),
    env: agyEnv(dir, { ...(await harnessEnv()), ...guardInstanceEnv() }),
    appVersion,
    nativeId: null,
    session: { mcpServers: [] },
    onUpdate: () => undefined,
    onPermission: async () => null,
    onExit: () => undefined
  })
  try {
    return await readModels(engine)
  } finally {
    await engine.close()
  }
}

/**
 * The host's Antigravity rows: every signed-in profile asked once, the rows
 * the union by id (the first profile's order and default first). Empty when
 * every profile is signed out; null, keeping the rows it had, when agy is not
 * installed or a probe failed some other way. Runs at boot, on
 * `catalog.get {refresh}` and after a sign-in; never on a timer.
 */
export async function probeCatalog(slots: readonly string[] = profileSlots()): Promise<{ models: ModelInfo[]; defaultModel: string } | null> {
  if (!slots.length) return null
  let binary: string
  try {
    binary = (await resolveAgyBinary()).path
  } catch {
    return null
  }
  let union: { models: ModelInfo[]; defaultModel: string } | null = null
  let failed = false
  for (const slot of slots) {
    let read
    try {
      read = await probeSlot(slot, binary)
    } catch (err) {
      const words = err instanceof Error ? err.message : String(err)
      // A signed-out profile has nothing to offer; anything else is the probe's failure.
      if (words.startsWith(AGY_SIGNED_OUT)) bySlot.delete(slot)
      else {
        failed = true
        console.error(`[catalog] antigravity ${slot}: ${words.split('\n', 1)[0]}`)
      }
      continue
    }
    const rows = agyModels(read.reads, read.current)
    bySlot.set(slot, rows)
    union ??= { models: [], defaultModel: rows.defaultModel }
    for (const m of rows.models) {
      const had = union.models.find((u) => u.id === m.id)
      if (!had) union.models.push(m)
      else had.reasoning = REASONING_LEVELS.filter((l) => had.reasoning.includes(l) || m.reasoning.includes(l))
    }
  }
  for (const slot of bySlot.keys()) if (!slots.includes(slot)) bySlot.delete(slot)
  return union ?? (failed ? null : { models: [], defaultModel: '' })
}
