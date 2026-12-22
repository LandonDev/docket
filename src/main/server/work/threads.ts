import { maskGuestAddresses } from '@shared/work/guestChip'
import { harnessDeniedOf, unloadedRefusal } from './narrowing'
import { writtenByOwner, type SessionMeta, type UserTextBy } from '@shared/events'
import { accessCeiling, type Capability } from '@shared/capabilities'
import { projectThread, sessionScopeOf, WORK_HOME } from '@shared/work'
import { OWNER_PREFIX } from '../remote/crossHostThreads'
import type { CtxPart } from './ctx'
import { WORK_MODULES, type WorkCtx, plainModules } from './modules'
import { fileUnder } from './projects/mirrors'
import { modulePreambles } from './preamble'
import { askedUp, confirmJob } from './scope'
import { rowOf } from './sessionRow'

/**
 * `ctx.threads`: what a Work module asks of the session registry. A routine
 * or a watch starts a thread (`start`), a decided act wakes one (`resume`),
 * and a write that claims the owner asked for it is checked against what the
 * owner typed (`ownerSaid`, architecture §6.7).
 *
 * This part also hands the registry the modules' preamble parts, since the
 * registry may not import the module list itself (work/preamble.ts).
 */

/** A quote shorter than this, once spaces are collapsed, proves nothing. */
export const OWNER_QUOTE_MIN = 12

const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

export interface OwnerWords {
  get(id: string): SessionMeta | null | undefined
  /** A thread's `user-text` rows, oldest first, with who wrote each (absent on a row from before F1). */
  userTexts(id: string): { text: string; by?: UserTextBy }[]
  /** The host that started the thread from another host, if one did. */
  farOwner(id: string): string | null
}

/**
 * The messages of a thread that are the owner's own typing: the rows the
 * owner wrote (events.ts `writtenByOwner`) in the thread and in every thread
 * above it, since a subagent works from its parent's words. A row says who
 * wrote it: the owner at a window of this host, a client key that could
 * approve (the owner's own device, a host's desktop), or not the owner (a
 * thread, a host, a key of the MCP facade, the app). So the owner's own
 * messages count in a thread another thread or a routine started, and a
 * message a facade key sent never does.
 *
 * Rows from before F1 carry no `by`, and are read as M6 read every row: one
 * counts only in a thread at the top of its tree into which no model could
 * have written (not a routine's, not a batch thread, not one another thread
 * started here or from another host). Where this cannot tell, it says no: a
 * write that fails the check becomes a suggestion, which is the safe side.
 */
export function ownerMessages(words: OwnerWords, sessionId: string): string[] {
  const chain: SessionMeta[] = []
  for (let at = words.get(sessionId), hops = 0; at && hops < 32; at = at.parentId ? words.get(at.parentId) : null, hops++) chain.push(at)
  const top = chain.at(-1)
  const legacyCounts = !!top && !top.parentId && !(top.routineRunId || top.masterId || top.startedBy || words.farOwner(top.id))
  return chain.flatMap((thread) =>
    words.userTexts(thread.id).flatMap((row) => {
      if (row.by) return writtenByOwner(row.by) ? [row.text] : []
      return legacyCounts && thread === top ? [row.text] : []
    })
  )
}

/** A chip's head as the composer writes it into a message (renderer work/canvas/chips.ts `chipLine`). */
const CHIP_HEAD = /^About this (task|mail|event|selection|conversation|file): /

/**
 * What the owner typed in a message, without the chips Ask put in it: a chip's head line and the
 * `> ` lines of the selection quoted under it are words of a mail, a task or the document itself,
 * which he selected and did not write. A `> ` line he typed himself, not under a chip, stays.
 */
export function typedWords(text: string): string {
  const kept: string[] = []
  let inChip = false
  for (const line of text.split('\n')) {
    if (CHIP_HEAD.test(line)) {
      inChip = true
      continue
    }
    if (inChip && line.startsWith('> ')) continue
    inChip = false
    kept.push(line)
  }
  return kept.join('\n')
}

/** The shortest name of a thing that binds a message to it: a shorter one is in too many messages to say which thing was meant. */
export const OWNER_NAME_MIN = 3

/**
 * Where a name may start and end in a message: never inside a longer word, path or id ("/a/w/Plan.tcdoc" is not
 * "/w/Plan.tcdoc", nor is "/w/Plan.tcdoc.old.tcdoc"). It ends at a space, the text's end or a closing mark; a
 * sentence's own mark after it (".", ",", "?") only when a space, a closing mark or the end follows that too.
 */
const BEFORE = /[\s("'“‘«[{,`]/
const CLOSES = /[\s)"'”’»\]}`]/
const STOPS = /[.,;:!?]/
const endsAt = (text: string, end: number): boolean =>
  end === text.length || CLOSES.test(text[end]!) || (STOPS.test(text[end]!) && (end + 1 === text.length || CLOSES.test(text[end + 1]!)))
const namedIn = (text: string, name: string): boolean => {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    if ((at === 0 || BEFORE.test(text[at - 1]!)) && endsAt(text, at + name.length)) return true
  }
  return false
}

/**
 * What the head line of a chip Ask put in a message names as its reference (renderer work/canvas/chips.ts `chipLine`,
 * @shared/work `chipRefWords`): the words in the head's last parentheses. A file chip's are its ref as JSON, its own
 * parentheses written `\u0028` and `\u0029`; a LifeOS thing's "LifeOS <table> <id>"; a canvas item's "canvas item <id>"
 * (answered as `item:<id>`); a file's path as it is, which `pointsAt` matches by the line's end.
 */
function chipRefs(line: string): string[] {
  const refs: string[] = []
  const json = /\((\{[^()]*\})\)$/.exec(line)
  if (json) {
    try {
      const ref = JSON.parse(json[1]!) as { path?: unknown; id?: unknown }
      for (const v of [ref.path, ref.id]) if (typeof v === 'string') refs.push(v)
    } catch {
      // not a ref of ours
    }
  }
  const lifeos = /\(LifeOS \S+ (\S+)\)$/.exec(line)
  if (lifeos) refs.push(lifeos[1]!)
  const item = /\(canvas item (\S+)\)$/.exec(line)
  if (item) refs.push(`item:${item[1]}`)
  return refs
}

/**
 * Whether one message of his points at a thing by one of `ids`, exactly as written: in the words he typed himself
 * (whole, never inside a longer path or id), or as the reference of a chip Ask put in it, never its label or the words
 * it quotes. An identity is not prose: no case or spacing is folded, since on a case-sensitive disk /w/plan.tcdoc is
 * another file than /w/Plan.tcdoc.
 */
function pointsAt(text: string, ids: readonly string[]): boolean {
  if (ids.some((id) => namedIn(typedWords(text), id))) return true
  return text.split('\n').some((line) => CHIP_HEAD.test(line) && (ids.some((id) => line.endsWith(` (${id})`)) || chipRefs(line).some((ref) => ids.includes(ref))))
}

/** A path as one is written: from the root, or from a drive's letter. */
const PATH = String.raw`(?:\/|[A-Za-z]:[\\/])`
const TYPED_PATH = new RegExp(String.raw`(?:^|[\s("'“‘«[{,])(${PATH}[^\s"'”’»\]},;!?()]+\.[A-Za-z0-9]{1,8})(?=$|[\s)"'”’»\]},.;:!?])`, 'g')

/** The files one message of his points at: each file chip's path (its JSON ref's, or the one its head ends on) and each path he typed. */
function filesIn(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (!CHIP_HEAD.test(line)) continue
    const json = /\((\{[^()]*\})\)$/.exec(line)
    if (json) {
      try {
        const ref = JSON.parse(json[1]!) as { path?: unknown }
        if (typeof ref.path === 'string') out.push(ref.path)
      } catch {
        // not a ref of ours
      }
      continue
    }
    const end = new RegExp(String.raw`\((${PATH}[^()]*)\)$`).exec(line)
    if (end) out.push(end[1]!)
  }
  for (const m of typedWords(text).matchAll(TYPED_PATH)) out.push(m[1]!)
  return out
}

/**
 * Whether the owner typed `quote` in the thread: found whole in one of the owner's messages, letter case and spacing
 * aside. With `about`, the same message must also point at one of those exactly (`pointsAt`): for a document, what
 * identifies it alone (its path, its LifeOS id, the canvas item it is), never a title two documents may share or one
 * inside another's ("Plan" in "Travel Plan"). Words he wrote about one document never stand for a change to another.
 * With `only`, that message points at no other file either: words in a message about two decks do not say which.
 */
export function ownerSaid(words: OwnerWords, sessionId: string, quote: string, about?: readonly string[], only = false): boolean {
  const want = plain(quote)
  if (want.length < OWNER_QUOTE_MIN) return false
  const ids = about?.filter((id) => id.length >= OWNER_NAME_MIN)
  if (ids && !ids.length) return false
  return ownerMessages(words, sessionId).some((text) => plain(typedWords(text)).includes(want) && (!ids || (pointsAt(text, ids) && (!only || filesIn(text).every((file) => ids.includes(file))))))
}

export const threadsPart: CtxPart<'threads'> = (ctx, deps) => {
  const { registry, store } = deps
  // He wrote in a thread once and it stays so: a thread he never wrote in is read again, its newest rows alone.
  const wroteIn = new Set<string>()
  const wrote = (sessionId: string): boolean => {
    if (wroteIn.has(sessionId)) return true
    const his = registry.recentUserTexts(sessionId, 400).some((row) => row.event.type === 'user-text' && !!row.event.by && writtenByOwner(row.event.by))
    if (his) wroteIn.add(sessionId)
    return his
  }
  // The registry asks here for what the modules add to a Work thread's preamble.
  // The registry asks here what a thread's harness is denied, so a harness spawned under another narrowing never takes a turn.
  registry.narrowingOf = (sessionId) => harnessDeniedOf(sessionId)
  // And whether it may run at all: a thread whose narrowing pillar did not load runs no turn (narrowing.ts).
  registry.turnRefusalOf = (sessionId) => unloadedRefusal(sessionId)
  registry.workPreambleParts = (session) => {
    const scope = ctx.scopeOf(session.id)
    // His own plain thread in a repo is told nothing of a module it has no tools of (work/modules.ts `plainModules`;
    // its tools: work/ctx.ts `moduleTools`).
    const plain = sessionScopeOf(session) !== 'work' && !projectThread(session)
    return scope ? modulePreambles(scope, plain ? plainModules(WORK_MODULES) : WORK_MODULES, ctx.log) : []
  }
  const words: OwnerWords = {
    get: (id) => registry.get(id),
    userTexts: (id) => registry.eventsAfter(id, 0).flatMap((row) => (row.event.type === 'user-text' ? [{ text: row.event.text, ...(row.event.by ? { by: row.event.by } : {}) }] : [])),
    farOwner: (id) => store.getSetting(`${OWNER_PREFIX}${id}`)
  }
  // A thread about a task in a LifeOS project files under that project, as a window's start does (docs/agents/work.md
  // "Threads file into their projects"); a project that is finished or out of reach starts it loose, and says why.
  const filedUnder = async (o: Parameters<WorkCtx['threads']['start']>[0]): Promise<string | null> => {
    const taskId = o.about?.ref.at === 'lifeos' && o.about.ref.table === 'tasks' ? o.about.ref.id : undefined
    if (!taskId && !o.lifeosProjectId) return null
    const workspace = registry.listWorkspaces().find((w) => w.id === o.workspaceId)
    if (!workspace) return null
    const filed = await fileUnder(ctx, registry, workspace, { ...(taskId ? { taskId } : {}), ...(o.lifeosProjectId ? { lifeosProjectId: o.lifeosProjectId } : {}) })
    if (filed.projectId === null && filed.why) {
      ctx.log(`threads: started loose in ${workspace.name}: ${filed.why}`)
      o.onLoose?.(filed.why)
    }
    return filed.projectId
  }
  return {
    threads: {
      async start(o) {
        if (!ctx.enabled()) throw new Error('Work is off on this host')
        const chat = o.workspaceId === WORK_HOME
        const projectId = o.projectId ?? (chat ? null : await filedUnder(o))
        const thread = await registry.startWith(
          {
            scope: 'work',
            threadType: 'chat',
            ...(projectId ? { projectId } : { workspaceId: chat ? null : o.workspaceId }),
            // His Thread defaults for the workspace, the rule a window's draft takes (sessions.ts create), unless the
            // caller names a model (a routine's own); the host fits the effort to the model it resolves to.
            ...(o.model ? { model: o.model } : {}),
            ...(o.reasoning ? { reasoning: o.reasoning } : {}),
            // Its access is his default for the workspace (sessions.ts create); what leaves is held by the Outbox at any access.
            ...(o.about ? { about: o.about } : {}),
            ...(o.title ? { title: o.title } : {})
          },
          o.text,
          {
            ...(o.routineRunId ? { routineRunId: o.routineRunId } : {}),
            // A start a remote key pressed for holds to that key's ceiling (shared/capabilities.ts accessCeiling).
            ...(o.by?.kind === 'remote' ? { ceiling: accessCeiling(o.by.caps as Capability[]) } : {})
          }
        )
        if (sessionScopeOf(thread) !== 'work' && !(projectThread(thread) && thread.linkFrom?.workspaceId === o.workspaceId))
          throw new Error(`thread ${thread.id} was not made in this job`)
        return thread.id
      },
      async resume(sessionId, notice) {
        const thread = registry.get(sessionId)
        if (!thread) throw new Error(`unknown thread: ${sessionId}`)
        // A job's thread in a repo is woken as the job's own threads are; one whose link he removed no longer is.
        await confirmJob(registry, thread)
        // The app's own line, delivered as a report is: never a row that reads as the owner's message.
        registry.deliverAgentReport(sessionId, { agentId: 'work', title: 'Work', status: 'notice', text: maskGuestAddresses(notice) })
      },
      ownerSaid: (sessionId, quote, about, only) => ownerSaid(words, sessionId, quote, about, only),
      // His own rows by author (events.ts `writtenByOwner`); a row with no author, an app's or a thread's never counts.
      ownerRecent: (sessionId, count) =>
        registry
          .recentUserTexts(sessionId, Math.max(count * 4, 12))
          .flatMap((row) => (row.event.type === 'user-text' && row.event.by && writtenByOwner(row.event.by) ? [{ seq: row.seq, at: row.ts, text: row.event.text }] : []))
          .slice(0, count),
      // (undecorated rows: a Work root's decoration reads the Outbox, which asks this)
      asked: (sessionId) => askedUp((id) => rowOf(registry, id), wrote, sessionId),
      fresh: (sessionId) => !!registry.get(sessionId) && !registry.hasUserText(sessionId),
      async rearm(sessionId) {
        if (registry.get(sessionId) && !registry.hasUserText(sessionId)) await registry.restart(sessionId)
      }
    }
  }
}
