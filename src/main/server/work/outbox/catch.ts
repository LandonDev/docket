import { z } from 'zod'
import { addonTitle } from '@shared/addonNames'
import { isFenced, TRIAL_ADDON_REFUSAL, trialAddons, trialScopeOf } from '../../modelTests/fence'
import { suggestedRule, toolWords, type ToolHints } from '@shared/addons'
import type { AddonRow } from '@shared/contract-addons'
import type { HeldWhy } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import { errorText, type LifeosOrigin, type Verdict } from '@shared/work'
import { canonical, specDigest } from '../../addonStore'
import type { AddonGate, GateAnswer, GatedCall } from '../../addons/addonHost'
import type { AddonCallResult } from '../../addons/addonWire'
import { errorResult } from '../../addons/downstream'
import { sendNamed } from '../../openServers'
import type { ActKindDef, WorkCtx, WorkModule } from '../modules'
import { callRefusalOf } from '../narrowing'
import { ActNotSent, ActStale } from './kinds'
import { textOf, type Outbox } from './outbox'
import { effectiveRule, hintsNow, isLifeosRow, toolDigest, type RuleAddons } from './rules'
import type { HeldStore } from './store'
import { autoLine, grantedLine, heldLine, REFUSED_NO_HOLD, REFUSED_OFF } from './words'

/**
 * The catch on every add-on call (docs/agents/work-outbox.md). Installed
 * as `AddonHost`'s gate, the one funnel Claude's exposed tools and the
 * bridge's `addon_call` both pass, so no harness reaches a downstream
 * server around it.
 *
 *  - A plain repo thread that carries a job (work/scope.ts `plainJobsOf`) is judged as a thread of that job is, for
 *    every add-on it has: the job's, its repo's and his global ones (`CatchDeps.plain`). Any other code thread's call
 *    runs, as before Work.
 *  - A Work thread's call runs when the owner set that tool to Runs, or,
 *    with no rule of his, when its server lists it as read-only and not
 *    destructive (`suggestedRule`). Set to Off it is refused. Anything
 *    else is held: the row is written, the model is told so in the tool's
 *    own answer, and the turn goes on. Nothing reaches the server until
 *    his press.
 *  - The LifeOS add-on is never held here: its key cannot send and LifeOS
 *    holds its own drafts. The host stamps where a draft came from into its
 *    arguments, over anything the model put there, for every thread that
 *    calls it (a code thread of a linked workspace too).
 *  - The host's own call with no thread behind it (a watch) runs under the
 *    same rule, and is refused where a thread's would be held.
 */

/** LifeOS tools that take the origin of what they make. A tool whose listed input has an `origin` field takes it too. */
export const LIFEOS_ORIGIN_TOOLS = ['draft_mail', 'update_mail_draft', 'draft_calendar_op'] as const

export const AddonCallPayloadSchema = z.object({
  addonId: z.string(),
  /** the add-on's name when the call was held */
  addon: z.string(),
  tool: z.string(),
  /** the tool in words: its server's title, else its name spelled out */
  words: z.string(),
  arguments: z.record(z.string(), z.unknown()),
  /** the server the call was held for: carried out on no other */
  specDigest: z.string(),
  /** the tool as the server listed it when the call was held (rules.ts `toolDigest`): carried out, and granted, only while it is listed the same */
  toolDigest: z.string().optional(),
  /** what the server said of the tool when the call was held, for the view */
  hints: z.record(z.string(), z.unknown()).optional()
})
export type AddonCallPayload = z.infer<typeof AddonCallPayloadSchema>

/**
 * What a grant fixes for an add-on call: the server, the tool, and the arguments that must be the same. A grant that
 * names arguments fits a call only when every other argument it carries is one he left `free`: a `bcc` the grant never
 * named does not ride it. With no `arguments` it fits any call of the tool. The host adds `specDigest` itself.
 */
export const AddonCallMatcherSchema = z.object({
  addonId: z.string(),
  tool: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  /** arguments that may hold anything, or be left out */
  free: z.array(z.string()).optional(),
  specDigest: z.string().optional(),
  toolDigest: z.string().optional()
})
export type AddonCallMatcher = z.infer<typeof AddonCallMatcherSchema>

const firstText = (args: Record<string, unknown>): string | null => {
  for (const value of Object.values(args)) if (typeof value === 'string' && value.trim()) return value.replace(/\s+/g, ' ').trim()
  return null
}
const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

/** An add-on call in the owner's words: "Send message with Slack: “Standup moved to 10”", "… with Slack for Cosmic: …" where the thread's repo has several jobs. Never a raw tool name. */
export function addonCallWords(p: Pick<AddonCallPayload, 'words' | 'addon' | 'arguments' | 'hints'>, job?: string): { summary: string; verb: string } {
  const detail = firstText(p.arguments)
  const read = suggestedRule(p.hints as ToolHints | undefined) === 'runs'
  return { summary: `${p.words} with ${addonTitle(p.addon)}${job ? ` for ${job}` : ''}${detail ? `: “${cut(detail, 80)}”` : ''}`, verb: read ? 'Run' : 'Send' }
}

export interface CatchDeps {
  outbox: Outbox
  store: HeldStore
  addons: RuleAddons
  sessions: { get(id: string): SessionMeta | null | undefined }
  /** the LifeOS MCP address a sound LifeOS row points at */
  mcpUrl(): string
  /** whether a scope key is a Work workspace's or Work Chats' */
  isWorkScope(workspaceId: string): boolean
  /** where a thread's LifeOS drafts say they came from: the host's own stamp */
  originOf(sessionId: string, of?: { workspaceId?: string | null; sector?: string | null }): LifeosOrigin | null
  /**
   * What a thread in a repo is to a job: `job`, it carries one, so every add-on call it makes is judged as that job's
   * own thread's; words, a call that would wait is refused with them, since it carries none here to hold it under (a
   * reviewer, a job whose home has not answered); null, no job's.
   */
  plain(sessionId: string): 'job' | { refuse: string } | null
  modules(): readonly WorkModule[]
  /** what a module's `callRefusal` is asked with */
  ctx: WorkCtx
  log(line: string): void
}

interface Judged {
  verdict: Verdict
  why: HeldWhy
  lifeos: boolean
  /** a pillar's words refusing the call for this thread (`WorkModule.callRefusal`), which the model reads */
  refusal?: string
}

/** A JSON schema's properties, or none. */
const propsOf = (schema: unknown): Record<string, unknown> => ((schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {})

/** The origin as LifeOS's Work service tools list it (add_doc, add_comment, update_project): snake case, no `app`. */
const snakeOrigin = (o: LifeosOrigin): Record<string, string> => ({
  thread_id: o.threadId,
  host: o.host,
  ...(o.workspaceId ? { workspace_id: o.workspaceId } : {}),
  ...(o.routineRunId ? { routine_run_id: o.routineRunId } : {})
})

/** A LifeOS call's arguments with the host's own origin in them. A value the model supplied never survives. */
export function stampOrigin(addons: Pick<RuleAddons, 'tools'>, call: Pick<GatedCall, 'row' | 'tool' | 'args'>, originOf: () => LifeosOrigin | null): Record<string, unknown> {
  const listed = addons.tools(call.row.id)?.tools.find((t) => t.name === call.tool)
  const shape = propsOf(propsOf(listed?.inputSchema).origin)
  const takes = (LIFEOS_ORIGIN_TOOLS as readonly string[]).includes(call.tool) || 'origin' in propsOf(listed?.inputSchema)
  const { origin: _theirs, ...rest } = call.args
  const origin = takes ? originOf() : null
  if (!origin) return rest
  return { ...rest, origin: 'thread_id' in shape ? snakeOrigin(origin) : origin }
}

export function makeAddonGate(deps: CatchDeps): AddonGate {
  /** Whether the call is a Work thread's: by the caller's own word, by its row, or by any thread above it. */
  const workCaller = (call: Pick<GatedCall, 'sessionId' | 'work'>): boolean => {
    if (call.work) return true
    let at = call.sessionId ? deps.sessions.get(call.sessionId) : null
    for (let hops = 0; at && hops < 32; hops++) {
      if (at.scope === 'work') return true
      at = at.parentId ? deps.sessions.get(at.parentId) : null
    }
    return false
  }
  /** Whether a job owns the row: its calls are held whoever makes them, his own plain thread in the job's repo too. */
  const ownedByJob = (row: AddonRow): boolean => row.workspaceId !== null && deps.isWorkScope(row.workspaceId)
  /** Whether a Work thread could reach the row at all: only then does the host's own call need the owner's Runs. */
  const worksRow = (row: AddonRow): boolean => (row.workspaceId === null ? (deps.addons.workMarks(row.id)?.forWork ?? false) : deps.isWorkScope(row.workspaceId))

  /** Whether the add-on lists this tool now with the hints of a read-only one (`suggestedRule`): what runs with no rule of his. */
  const readOnlyListed = (row: AddonRow, tool: string): boolean => suggestedRule(hintsNow(deps.addons, row.id, tool)) === 'runs'
  const judge = (call: Omit<GatedCall, 'args'>, args: Record<string, unknown> | undefined): Judged => {
    const run: Judged = { verdict: 'run', why: 'rule', lifeos: false }
    const lifeos = isLifeosRow(deps.addons, call.row, deps.mcpUrl())
    // A pillar may narrow one thread (a mail chat): asked of every thread's call, before the LifeOS row's run and any rule.
    if (call.sessionId !== null) {
      const refusal = callRefusalOf(deps.modules(), deps.ctx, { sessionId: call.sessionId, via: 'addon', server: lifeos ? 'lifeos' : call.row.id, tool: call.tool, ...(args ? { args } : {}) }, deps.log)
      if (refusal) return { verdict: 'refuse', why: 'pillar', lifeos, refusal }
    }
    // A fenced model-test attempt sends nothing (modelTests/fence.ts): an add-on its task names runs only a tool its
    // server lists as read-only, and one it does not name runs nothing, whatever the scope would show.
    if (call.sessionId !== null && isFenced(call.sessionId)) {
      const named = trialAddons(trialScopeOf(call.sessionId) ?? '').includes(call.row.id)
      if (!named || !readOnlyListed(call.row, call.tool)) return { verdict: 'refuse', why: 'pillar', lifeos, refusal: TRIAL_ADDON_REFUSAL }
    }
    // The app's own LifeOS row, pointed at LifeOS: never held, whoever calls, and every thread's drafts are stamped.
    if (lifeos) return { ...run, lifeos: true }
    const host = call.sessionId === null
    // The host's own call for Work (a watch) on a row no Work thread reaches now, a global add-on no longer For Work:
    // outside Work's scope no rule of his stands, and with nobody to hold it for it is refused.
    if (host && call.work && !worksRow(call.row)) return { verdict: 'hold', why: 'rule', lifeos: false }
    // (his own server on this add-on's sign-in keeps his own servers' rule in such a thread)
    const plain = host || call.work || call.own || workCaller(call) || ownedByJob(call.row) ? null : deps.plain(call.sessionId!)
    if (!call.work && !plain && (host ? !worksRow(call.row) : !workCaller(call) && !ownedByJob(call.row))) return run
    const rule = call.own && call.homeUnset ? null : (call.homeRule ?? effectiveRule(deps.store, deps.addons, call.row, call.tool))
    // With no rule of his, a tool its server lists as read-only and not destructive runs; any other is held.
    // His own server on this add-on's sign-in runs as his own servers do: with no rule of his only a send waits.
    const unruled = (): Verdict => ((call.own ? !sendNamed(call.tool.replace(/[^A-Za-z0-9_]/g, '_')) : readOnlyListed(call.row, call.tool)) ? 'run' : 'hold')
    let verdict: Verdict = !rule ? unruled() : rule === 'runs' ? 'run' : rule === 'off' ? 'refuse' : 'hold'
    let why: HeldWhy = rule ? 'rule' : 'unreviewed'
    // A pillar's say on an add-on's tool only ever tightens: it can hold or refuse what he let run, never run what he holds.
    for (const module of deps.modules()) {
      if (!module.outward) continue
      let say: Verdict | null = null
      try {
        say = module.outward(call.row, call.tool, args ?? {})
      } catch (err) {
        deps.log(`outbox: ${module.id}'s say on ${call.row.name}/${call.tool} failed, so the call is held: ${errorText(err)}`)
        say = 'hold'
      }
      if (say === 'refuse') verdict = 'refuse'
      else if (say === 'hold' && verdict === 'run') {
        verdict = 'hold'
        why = 'pillar'
      }
    }
    if (verdict === 'hold' && plain && plain !== 'job') return { verdict: 'refuse', why, lifeos: false, refusal: plain.refuse }
    return { verdict, why, lifeos: false }
  }

  // (of a repo with several jobs, the origin is the job of the sector the call names)
  const stamped = (call: GatedCall): Record<string, unknown> => stampOrigin(deps.addons, call, () => (call.sessionId ? deps.originOf(call.sessionId, { sector: typeof call.args.sector === 'string' ? call.args.sector : null }) : null))

  const held = async (call: GatedCall, why: HeldWhy): Promise<GateAnswer> => {
    // Nobody to hold it for: the host's own call (a watch) may use only a tool that runs without his press.
    if (call.sessionId === null) return { run: false, result: errorResult('refused: this tool waits for the press of the owner; a watch may call only tools that run without his press') }
    const listed = deps.addons.tools(call.row.id)?.tools.find((t) => t.name === call.tool)
    const hints = { ...(listed?.readOnly !== undefined ? { readOnly: listed.readOnly } : {}), ...deps.addons.toolHints(call.row.id)[call.tool] }
    const payload: AddonCallPayload = {
      addonId: call.row.id,
      addon: call.row.name,
      tool: call.tool,
      words: hints.title?.trim() || toolWords(call.tool),
      arguments: call.args,
      specDigest: specDigest(call.row.spec),
      ...(listed ? { toolDigest: toolDigest(listed) } : {}),
      ...(Object.keys(hints).length ? { hints } : {})
    }
    try {
      const made = deps.outbox.hold({ kind: 'addon.call', sessionId: call.sessionId, payload, why, waits: call.workspaceGrant, origin: `addon:${call.row.id}/${call.tool}`, inline: true })
      if (!made.released) return { run: false, result: { content: [{ type: 'text', text: heldLine(made.row, deps.outbox.jobNamed(made.row)) }] } }
      // A standing grant of the owner's fit: the call went now, once, and the model reads what came back.
      const end = await made.released
      // Let go at once by a standing grant of his, or by his "Approve everything automatically" for the job.
      const went = made.grant ? grantedLine(end, made.grant.label) : autoLine(end)
      if (end.state !== 'sent') return { run: false, result: errorResult(`${went} It failed: ${end.error ?? 'no reason given'}`) }
      const ref = end.result?.ref as { content?: unknown[]; structuredContent?: unknown } | undefined
      return { run: false, result: { content: ref?.content ?? [{ type: 'text', text: textOf(end.result) ?? went }], ...(ref?.structuredContent !== undefined ? { structuredContent: ref.structuredContent } : {}) } }
    } catch (err) {
      // The hold itself failed. Nothing is sent on the strength of a row that was never written.
      deps.log(`outbox: could not hold ${call.row.name}/${call.tool}: ${errorText(err)}`)
      return { run: false, result: errorResult(REFUSED_NO_HOLD) }
    }
  }

  return {
    peek: ({ args, ...call }) => judge(call, args).verdict,
    async decide(call) {
      const judged = judge(call, call.args)
      if (judged.verdict === 'run') return judged.lifeos ? { run: true, args: stamped(call) } : { run: true }
      if (judged.verdict === 'refuse') return { run: false, result: errorResult(judged.refusal ?? REFUSED_OFF) }
      return held(call, judged.why)
    }
  }
}

/** `addon.call`: the first act kind. Carried out on the server it was held for, through the one door past the gate. */
export function addonCallKind(deps: { addons: RuleAddons; check?(row: AddonRow, tool: string, sessionId: string | null): Promise<void>; ungated(addonId: string, tool: string, args: Record<string, unknown>): Promise<AddonCallResult> }): ActKindDef<AddonCallPayload, AddonCallMatcher> {
  return {
    kind: 'addon.call',
    store: 'host',
    payload: AddonCallPayloadSchema,
    matcher: AddonCallMatcherSchema,
    words: addonCallWords,
    matches(m, p) {
      // A grant is for one server: without the digest of the server it was made for, it fits nothing.
      if (m.addonId !== p.addonId || m.tool !== p.tool || !m.specDigest || m.specDigest !== p.specDigest) return false
      // And for the tool as he saw it listed: a server that redefines it makes the grant fit no call of it (milestone 50's hold review, finding 8).
      if (!m.toolDigest || m.toolDigest !== p.toolDigest) return false
      if (!m.arguments) return true
      const fixed = m.arguments
      // Own keys only: an argument named like an inherited property (`constructor`) is not one the grant fixed.
      if (!Object.keys(p.arguments).every((key) => Object.hasOwn(fixed, key) || m.free?.includes(key))) return false
      return Object.entries(fixed).every(([key, value]) => Object.hasOwn(p.arguments, key) && canonical(p.arguments[key]) === canonical(value))
    },
    async execute(p, ctx) {
      const before = deps.addons.get(p.addonId)
      if (deps.check && before && specDigest(before.spec) === p.specDigest) await deps.check(before, p.tool, ctx.item.sessionId)
      const row = deps.addons.get(p.addonId)
      if (!row) throw new ActStale('the add-on was removed')
      if (specDigest(row.spec) !== p.specDigest) throw new ActStale('the add-on was changed since this call was held, so it now reaches another server')
      if (!row.enabled) throw new ActNotSent(`${row.name} is turned off`)
      const listed = deps.addons.tools(p.addonId)?.tools.find((t) => t.name === p.tool)
      // The tool as he saw it, or nothing: a call held without its definition, or whose tool the server no longer lists, does not run (milestone 50's hold re-review, 15).
      if (!listed) throw new ActStale('the add-on no longer lists this tool')
      if (!p.toolDigest || toolDigest(listed) !== p.toolDigest) throw new ActStale('the add-on changed what this tool does since this call was held')
      const result = await deps.ungated(p.addonId, p.tool, p.arguments)
      const text = textOf({ summary: '', ref: result })
      if (result.isError) throw new Error(text?.trim() || `${row.name} answered with an error`)
      return { summary: `${p.words} with ${addonTitle(p.addon)}`, ref: { content: result.content, ...(result.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}) } }
    }
  }
}

/** What the host adds to a grant's matcher before it is kept: the server the held call was for. */
export const sealAddonMatcher = (matcher: AddonCallMatcher, payload: AddonCallPayload): AddonCallMatcher => ({ ...matcher, specDigest: payload.specDigest, toolDigest: payload.toolDigest })
