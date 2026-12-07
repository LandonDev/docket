import { nanoid } from 'nanoid'
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'
import { clampReasoning, modelInfo, resolveModel, supportsContext1m, type ProviderId, type Reasoning } from '@shared/catalog'
import type { CreateSessionInput } from '@shared/contract'
import type { Attachment, SessionMeta, UserTextBy } from '@shared/events'
import {
  LOOK_BUILD_NOTES_MAX,
  LOOK_NOTE_MAX,
  LOOK_PICTURE_MAX_BYTES,
  LOOK_ROUNDS_MAX,
  LOOK_THUMB_EDGE,
  LOOK_TITLE_MAX,
  LOOKS_PER_ROUND_MAX,
  ThreadLooksSchema,
  letterOf,
  lookLetter,
  looksOfRound,
  newestRound,
  noLooks,
  type Look,
  type LookBuilt,
  type ThreadLooks
} from '@shared/looks'
import type { RolePick } from '@shared/standingRules'

/**
 * A prototype thread's looks on its host (docs/agents/prototype-threads.md):
 * the row that keeps them, the pin, and the pick that starts the build.
 *
 * One settings row per thread (`looks:<sessionId>`), its pictures copied
 * into `<the thread's attachment folder>/looks/`, so a look outlives the
 * scratch worktree it was pictured from and goes when the thread's
 * attachments do. Every change is told to the listeners (the `looks` push,
 * the board's digest).
 *
 * "Build this" (`build`) starts an implementation thread as the prototype's
 * sibling: same project, on the implementer row of its master's recipe
 * where there is one, else the prototype's own model and effort
 * (`buildRunOf`), in its master's batch when it has one, its first message the look, its branch and what he wrote in the
 * prototype thread, with the picture and the thread itself attached. His
 * press starts a new thread of his, at his New threads access; the thread's
 * own `build_look` starts an agent's child, at the prototype's access and no
 * more (docs/agents/new-thread-access.md). The pick is kept, and whoever
 * started the prototype hears which look won.
 */

const ROW_PREFIX = 'looks:'
const PICTURE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
/** How many of his messages a build's brief carries, and how much of each. */
export const HIS_NOTES_MAX = 12
export const HIS_NOTE_CHARS = 1_500

export interface PinLookArgs {
  title: string
  note: string
  picture?: string
  url?: string
  branch?: string
  newRound?: boolean
}

export interface BuildLookArgs {
  /** the look: its id, its letter in the newest round, or its title */
  look: string
  notes?: string
}

export interface LooksDeps {
  registry: {
    get(sessionId: string): SessionMeta | null
    startWith(input: CreateSessionInput, text: string, opts?: { attachments?: Attachment[]; by?: UserTextBy; ceiling?: SessionMeta['permission'] }): Promise<SessionMeta>
    deliverAgentReport?(sessionId: string, report: { agentId: string; title: string; status: string; text: string }): void
    onRemoved?(listener: (sessionIds: string[]) => void): () => void
  }
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
  }
  /** Where the thread's attachments land (attachmentDir.ts); the looks go in `looks/` under it. */
  attachmentDir(session: SessionMeta): string
  /** A picture's own size, and its bytes scaled to fit `edge` as a PNG (`small` null when it already fits); null when the host cannot read it (no Electron, an unreadable image). */
  scale?(bytes: Buffer, edge: number): Promise<Scaled | null>
  /** What he wrote in the thread after its first message, oldest first (his notes on the looks). */
  hisNotes?(sessionId: string): Promise<string[]>
  /** The batch a thread started from this one joins (orchestration.ts batchMembershipOf). */
  membership?(starter: SessionMeta): { masterId: string } | {}
  /** The implementer row of the recipe the prototype's master holds (masterRules.ts `pickFor`); none outside a batch or where the master names none. */
  implementer?(proto: SessionMeta): RolePick | undefined
  now?: () => number
}

/** What the host read of a picture: its size, and a small copy when it is larger than the edge asked for. */
export interface Scaled {
  width: number
  height: number
  small: Buffer | null
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Electron's nativeImage, where this process has it (the app; never a unit test). */
export async function electronScale(bytes: Buffer, edge: number): Promise<Scaled | null> {
  try {
    const electron = (await import('electron')) as unknown as { nativeImage?: typeof import('electron').nativeImage }
    const native = electron.nativeImage
    if (!native) return null
    const img = native.createFromBuffer(bytes)
    if (img.isEmpty()) return null
    const { width, height } = img.getSize()
    const k = Math.min(1, edge / Math.max(width, height))
    const small = k >= 1 ? null : img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' }).toPNG()
    return { width, height, small }
  } catch {
    return null
  }
}

/** What a build runs on. */
export interface BuildRun {
  provider: ProviderId
  model: string
  reasoning: Reasoning
  context1m: boolean
}

/**
 * The model a picked look is built on: the implementer row of the master's
 * recipe where the prototype is in a batch whose master names one this host
 * serves (the row's effort and window where its model takes them), else the
 * prototype's own model, effort and window.
 */
export function buildRunOf(proto: Pick<SessionMeta, 'provider' | 'model' | 'reasoning' | 'context1m'>, row?: RolePick): BuildRun {
  const own: BuildRun = { provider: proto.provider, model: proto.model, reasoning: proto.reasoning, context1m: !!proto.context1m && supportsContext1m(proto.provider, proto.model) }
  if (!row) return own
  const routed = resolveModel(row.provider ?? proto.provider, row.model)
  const info = modelInfo(routed.provider, routed.model)
  if (!info) return own
  return {
    provider: routed.provider,
    model: routed.model,
    reasoning: clampReasoning(routed.provider, routed.model, row.reasoning ?? info.defaultReasoning ?? proto.reasoning, info),
    context1m: !!row.context1m && supportsContext1m(routed.provider, routed.model, info)
  }
}

/** The first message of the thread that builds a picked look. */
export function buildBrief(proto: Pick<SessionMeta, 'id' | 'title'>, doc: ThreadLooks, look: Look, hisNotes: readonly string[], notes?: string): string {
  const letter = letterOf(doc.looks, look.id)
  const rounds = newestRound(doc.looks)
  const where = `look ${letter}${rounds > 1 ? ` of round ${look.round}` : ''}`
  const lines = [
    `Build the look he picked from the prototype thread "${proto.title}" (${proto.id}): ${where}, "${look.title}".`,
    `What sets it apart: ${look.note}`,
    look.branch
      ? `Its code is on the scratch branch ${look.branch}. That branch is a prototype and never merges: read it, take what is right from it, and build the real thing on the project branch.`
      : 'The look was shown as a picture alone: there is no code to start from.',
    look.picture ? `Picture: ${look.picture} (attached)` : null,
    look.url ? `It ran live at ${look.url} while the prototype thread's server was up.` : null
  ].filter((line): line is string => line !== null)
  const said = hisNotes.map((note) => note.trim()).filter(Boolean)
  if (said.length) lines.push('', 'What he wrote in the prototype thread, oldest first:', ...said.map((note) => `> ${note.replace(/\n/g, '\n> ')}`))
  const extra = notes?.trim()
  if (extra) lines.push('', `With the pick he said: ${extra}`)
  lines.push('', 'The prototype thread is attached: read it for the other looks and why this one won.')
  return lines.join('\n')
}

export class Looks {
  private readonly listeners = new Set<(doc: ThreadLooks) => void>()
  private readonly rows = new Map<string, ThreadLooks>()
  /** builds starting now, per thread: a second press joins the first */
  private readonly building = new Map<string, Promise<LookBuilt | string>>()
  private readonly now: () => number
  private detach: (() => void) | null = null

  constructor(private readonly deps: LooksDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Follow the registry: a deleted thread's row goes (its pictures go with its attachments). */
  attach(): () => void {
    if (this.detach) return this.detach
    const off = this.deps.registry.onRemoved?.((ids) => {
      for (const id of ids) {
        this.rows.delete(id)
        if (this.deps.store.getSetting(`${ROW_PREFIX}${id}`) !== null) this.deps.store.setSetting(`${ROW_PREFIX}${id}`, null)
      }
    })
    this.detach = () => {
      off?.()
      this.detach = null
    }
    return this.detach
  }

  onChange(listener: (doc: ThreadLooks) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** A thread's looks; none for a thread that pinned nothing. */
  get(sessionId: string): ThreadLooks {
    const held = this.rows.get(sessionId)
    if (held) return held
    let doc = noLooks(sessionId)
    const raw = this.deps.store.getSetting(`${ROW_PREFIX}${sessionId}`)
    if (raw) {
      try {
        const parsed = ThreadLooksSchema.safeParse(JSON.parse(raw))
        if (parsed.success) doc = { ...parsed.data, sessionId }
      } catch {
        // an unreadable row reads as no looks
      }
    }
    this.rows.set(sessionId, doc)
    return doc
  }

  private save(doc: ThreadLooks): void {
    this.rows.set(doc.sessionId, doc)
    this.deps.store.setSetting(`${ROW_PREFIX}${doc.sessionId}`, JSON.stringify(doc))
    for (const l of this.listeners) l(doc)
  }

  /** Why this thread pins and builds no looks, or null. */
  private refusal(session: SessionMeta, tool: string): string | null {
    if (session.threadType === 'prototype' && !session.parentId) return null
    return `refused: ${tool} is a prototype thread's tool, and this is ${session.parentId ? 'a subagent' : `a ${session.threadType ?? 'plain'} thread`}. ${session.parentId ? 'Send the look to the prototype thread that spawned you; it pins it.' : 'Show a picture with html_render, or ask the person for a prototype thread.'}`
  }

  /** `pin_look`: pin one look, or replace the one of that title in its round. Never throws. */
  async pin(caller: SessionMeta, args: PinLookArgs): Promise<string> {
    const session = this.deps.registry.get(caller.id) ?? caller
    const no = this.refusal(session, 'pin_look')
    if (no) return no
    const title = oneLine(args.title ?? '')
    const note = oneLine(args.note ?? '')
    if (!title) return 'refused: a look needs a title.'
    if (title.length > LOOK_TITLE_MAX) return `refused: the title is ${title.length} characters; ${LOOK_TITLE_MAX} at most.`
    if (!note) return 'refused: a look needs one line on what sets it apart (note).'
    if (note.length > LOOK_NOTE_MAX) return `refused: the note is ${note.length} characters; ${LOOK_NOTE_MAX} at most. One line: what sets this look apart.`
    const url = args.url?.trim() || undefined
    const picture = args.picture?.trim() || undefined
    if (!url && !picture) return 'refused: a look needs a picture, a live address (url), or both.'
    if (url && !/^https?:\/\/\S+$/i.test(url)) return `refused: url must be an http(s) address, not "${url.slice(0, 80)}".`
    if (picture) {
      if (!isAbsolute(picture)) return `refused: picture must be an absolute path, not "${picture.slice(0, 120)}".`
      if (!PICTURE_EXTS.has(extname(picture).toLowerCase())) return `refused: picture must be a png, jpg, webp or gif file, not "${extname(picture) || 'a file with no extension'}".`
      const info = await stat(picture).catch(() => null)
      if (!info?.isFile()) return `refused: no picture at ${picture}.`
      if (info.size > LOOK_PICTURE_MAX_BYTES) return `refused: the picture is ${(info.size / 1024 / 1024).toFixed(1)} MiB; ${LOOK_PICTURE_MAX_BYTES / 1024 / 1024} at most.`
    }

    const doc = this.get(session.id)
    const latest = newestRound(doc.looks)
    const round = latest === 0 ? 1 : args.newRound ? latest + 1 : latest
    if (round > LOOK_ROUNDS_MAX) return `refused: a thread keeps ${LOOK_ROUNDS_MAX} rounds at most.`
    const inRound = looksOfRound(doc.looks, round)
    const had = inRound.find((look) => look.title.toLowerCase() === title.toLowerCase())
    if (!had && inRound.length >= LOOKS_PER_ROUND_MAX) return `refused: a round holds ${LOOKS_PER_ROUND_MAX} looks at most. Start another with newRound: true, or pin again under a title already there to replace it.`
    // The branch holds for the looks that follow until the thread names another.
    const branch = args.branch?.trim() || had?.branch || doc.looks.at(-1)?.branch
    const id = had?.id ?? nanoid(10)

    let kept: { picture: string; thumb: string; width?: number; height?: number } | null = null
    if (picture) {
      try {
        kept = await this.keep(session, id, picture)
      } catch (err) {
        return `refused: the picture could not be kept (${err instanceof Error ? err.message : String(err)}).`
      }
    }
    const look: Look = {
      id,
      round,
      title,
      note,
      ...(kept ? kept : {}),
      ...(url ? { url } : {}),
      ...(branch ? { branch } : {}),
      at: this.now()
    }
    // Read again: another pin of this thread may have landed while the picture was copied.
    const now = this.get(session.id)
    const looks = now.looks.some((each) => each.id === id) ? now.looks.map((each) => (each.id === id ? look : each)) : [...now.looks, look]
    this.save({ ...now, looks })
    const shown = looksOfRound(looks, round)
    const letter = lookLetter(shown.findIndex((each) => each.id === id))
    const rounds = round > 1 ? ` of round ${round}` : ''
    return `${had ? 'Replaced' : 'Pinned'} look ${letter}${rounds}: "${title}" (${id}). He sees ${shown.length} look${shown.length === 1 ? '' : 's'}${round > 1 ? ' in this round' : ''}, at the top of this thread and on its master's board.`
  }

  /** The app's own copy of a look's picture, and its small one. */
  private async keep(session: SessionMeta, id: string, from: string): Promise<{ picture: string; thumb: string; width?: number; height?: number }> {
    const dir = join(this.deps.attachmentDir(session), 'looks')
    await mkdir(dir, { recursive: true })
    const ext = extname(from).toLowerCase()
    // A replaced look may change its picture's kind: the old files go first.
    await Promise.all([...PICTURE_EXTS].map((e) => rm(join(dir, `${id}${e}`), { force: true })))
    const picture = join(dir, `${id}${ext}`)
    await copyFile(from, picture)
    await rm(join(dir, `${id}.thumb.png`), { force: true })
    const read = await (this.deps.scale ?? (async () => null))(await readFile(picture), LOOK_THUMB_EDGE).catch(() => null)
    const size = read && read.width > 0 && read.height > 0 ? { width: read.width, height: read.height } : {}
    if (!read?.small) return { picture, thumb: picture, ...size }
    const thumb = join(dir, `${id}.thumb.png`)
    await writeFile(thumb, read.small)
    return { picture, thumb, ...size }
  }

  /** The look a thread's word names: an id, a letter of the newest round, or a title. */
  find(doc: ThreadLooks, named: string): Look | null {
    const want = oneLine(named)
    if (!want) return null
    const byId = doc.looks.find((look) => look.id === want)
    if (byId) return byId
    const shown = looksOfRound(doc.looks, newestRound(doc.looks))
    const letter = want.replace(/^look\s+/i, '').toUpperCase()
    const byLetter = shown.find((_, i) => lookLetter(i) === letter)
    if (byLetter) return byLetter
    const lower = want.toLowerCase()
    return [...shown, ...doc.looks].find((look) => look.title.toLowerCase() === lower) ?? null
  }

  /**
   * "Build this": start the implementation thread for a look, keep the pick,
   * tell whoever started the prototype. A look already picked answers its
   * build while that thread is there; a string is a refusal in words.
   */
  build(caller: SessionMeta, args: BuildLookArgs, by: UserTextBy, ceiling?: SessionMeta['permission']): Promise<LookBuilt | string> {
    const flying = this.building.get(caller.id)
    if (flying) return flying
    const run = this.buildNow(caller, args, by, ceiling).finally(() => this.building.delete(caller.id))
    this.building.set(caller.id, run)
    return run
  }

  private async buildNow(caller: SessionMeta, args: BuildLookArgs, by: UserTextBy, ceiling?: SessionMeta['permission']): Promise<LookBuilt | string> {
    const proto = this.deps.registry.get(caller.id) ?? caller
    const no = this.refusal(proto, 'build_look')
    if (no) return no
    const doc = this.get(proto.id)
    if (!doc.looks.length) return 'refused: this thread has pinned no looks yet; pin them with pin_look first.'
    const look = this.find(doc, args.look)
    if (!look) {
      const shown = looksOfRound(doc.looks, newestRound(doc.looks))
      return `refused: no look "${oneLine(args.look).slice(0, 80)}". The newest round has ${shown.map((each, i) => `${lookLetter(i)} "${each.title}"`).join(', ')}.`
    }
    if (doc.pick?.lookId === look.id) {
      const built = this.deps.registry.get(doc.pick.threadId)
      if (built && !built.archived) return { threadId: built.id, title: built.title }
    }
    const notes = args.notes?.trim().slice(0, LOOK_BUILD_NOTES_MAX)
    const hisNotes = (await this.deps.hisNotes?.(proto.id).catch(() => [])) ?? []
    const text = buildBrief(proto, doc, look, hisNotes.slice(-HIS_NOTES_MAX).map((note) => (note.length > HIS_NOTE_CHARS ? `${note.slice(0, HIS_NOTE_CHARS)}…` : note)), notes)
    const attachments: Attachment[] = [
      { path: `thread:${proto.id}`, name: proto.title, kind: 'thread', sessionId: proto.id },
      ...(look.picture ? [{ path: look.picture, name: `${look.title}${extname(look.picture)}`, kind: 'image' as const }] : [])
    ]
    const run = buildRunOf(proto, this.deps.implementer?.(proto))
    let built: SessionMeta
    try {
      built = await this.deps.registry.startWith(
        {
          provider: run.provider,
          model: run.model,
          reasoning: run.reasoning,
          ...(run.context1m ? { context1m: true } : {}),
          // The thread's own call starts an agent's child: the prototype's access and no more. His press
          // starts a new thread of his: no access is named, so the host gives his New threads set's.
          ...(by.kind === 'thread' ? { permission: proto.permission } : {}),
          projectId: proto.projectId,
          workspaceId: proto.workspaceId,
          ...(proto.projectId ? {} : { cwd: proto.cwd }),
          threadType: 'implementation',
          title: `Build ${look.title}`.slice(0, 80),
          parentId: null,
          startedBy: proto.id,
          // The build joins the prototype's batch, so its master's board holds it and it lands with the rest.
          ...(this.deps.membership?.(proto) ?? {})
        } as CreateSessionInput,
        text,
        { attachments, by, ...(ceiling ? { ceiling } : {}) }
      )
    } catch (err) {
      return `refused: the build did not start (${err instanceof Error ? err.message : String(err)}).`
    }
    this.save({ ...this.get(proto.id), pick: { lookId: look.id, threadId: built.id, at: this.now() } })
    this.tellStarter(proto, doc, look, built)
    return { threadId: built.id, title: built.title }
  }

  /** The prototype's master, else whoever started it, hears which look won. */
  private tellStarter(proto: SessionMeta, doc: ThreadLooks, look: Look, built: SessionMeta): void {
    const targetId = proto.masterId ?? proto.startedBy ?? proto.parentId
    if (!targetId || targetId === proto.id) return
    const target = this.deps.registry.get(targetId)
    if (!target || target.archived) return
    const letter = letterOf(doc.looks, look.id)
    const inBatch = built.masterId && built.masterId === targetId
    this.deps.registry.deliverAgentReport?.(targetId, {
      agentId: proto.id,
      title: proto.title,
      status: 'done',
      text: `<subagent-report>\nAutomatic notification: he picked a look from prototype thread "${proto.title}" (${proto.id}): look ${letter}, "${look.title}" (${look.note}). Implementation thread "${built.title}" (${built.id}) is building it${inBatch ? ' in your batch' : ''}${look.branch ? `, from the scratch branch ${look.branch}` : ''}. The other looks were not picked. Continue your work accordingly — do not reply to this notification itself.\n</subagent-report>`
    })
  }
}

/** Set by server/index.ts at boot; the app tools read it. */
let current: Looks | null = null
export function setLooks(looks: Looks | null): void {
  current = looks
}
export function looks(): Looks | null {
  return current
}

/** The tool's answer for a build: where the pick went, or the refusal. */
export function buildAnswer(result: LookBuilt | string): string {
  return typeof result === 'string' ? result : `Started implementation thread "${result.title}" (${result.threadId}) for that look. It builds the pick; this thread builds nothing more of it.`
}
