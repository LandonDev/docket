import type { LinksAnswer, WorkspaceLink } from '@shared/contract-work-links'
import { handled, NOT_HANDLED, workspaceKindOf } from '@shared/work'
import type { Caller, WorkCtx, WorkModule } from '../modules'
import { mustBePerson } from '../outbox/person'
import { hostReadOf } from '../peer'
import { linksHostOf, type LinksHost } from './host'
import { linksLiveElsewhere, ONLY_HE_LINKS } from './rule'
import { addLink, allLinks, dropLink, dropWorkspace, ensureLinksRows, onLinksChange, replaceCopies } from './store'

/**
 * The links pillar (docs/agents/workspace-links.md): a Work workspace of this
 * host joined to code workspaces of any host, by his press alone. A code
 * workspace's host keeps a copy of the rows that name it, pulled from each
 * Work host at start, every five minutes and on `refresh`.
 */

export const LINKS_PULL_MS = 5 * 60_000

const hostOf = (ctx: WorkCtx): LinksHost => {
  const host = linksHostOf(ctx)
  if (!host) throw new Error('work: links did not start on this host')
  return host
}

/** His press, and only his: a thread, a bridge, a peer host or an MCP key never links a workspace. */
export function mustBeHim(by: Caller): void {
  try {
    mustBePerson(by, 'admin')
  } catch {
    throw new Error(ONLY_HE_LINKS)
  }
}

/** The rows a Work host answered that name a workspace of this host, as this host keeps them. */
export function copiesFor(ctx: Pick<WorkCtx, 'host'>, host: Pick<LinksHost, 'workspaces'>, from: string, rows: readonly WorkspaceLink[]): WorkspaceLink[] {
  const here = host.workspaces()
  const ids = new Set(here.map((w) => w.id))
  const linkIds = new Set(here.flatMap((w) => (w.linkId ? [w.linkId] : [])))
  return rows.filter((l) => l.workHost === from && ((l.codeHost === ctx.host && ids.has(l.codeWorkspaceId)) || (!!l.codeLinkId && linkIds.has(l.codeLinkId))))
}

/** Pulls every reachable host's rows; a host that does not answer keeps the copy this host had. */
export async function pullLinks(ctx: WorkCtx, only?: string): Promise<void> {
  const read = hostReadOf(ctx)
  const host = linksHostOf(ctx)
  if (!read || !host) return
  for (const from of only ? [only] : read.hosts()) {
    try {
      const answer = await read.read<LinksAnswer>(from, 'links', 'list', {})
      replaceCopies(ctx.db, ctx.host, from, copiesFor(ctx, host, from, answer?.links ?? []))
    } catch (err) {
      ctx.log(`links: ${from} did not answer: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

export async function setLink(ctx: WorkCtx, params: { workWorkspaceId: string; code: { host: string; workspaceId: string; linkId?: string | null; name?: string }; linked: boolean }, by: Caller): Promise<LinksAnswer> {
  mustBeHim(by)
  const host = hostOf(ctx)
  const work = host.workspaces().find((w) => w.id === params.workWorkspaceId)
  if (!work) {
    const copy = allLinks(ctx.db).find((l) => l.workWorkspaceId === params.workWorkspaceId && l.workHost !== ctx.host)
    if (copy) throw new Error(linksLiveElsewhere(copy.workName, host.hostName(copy.workHost), !(hostReadOf(ctx)?.hosts().includes(copy.workHost) ?? false)))
    throw new Error(`unknown workspace: ${params.workWorkspaceId}`)
  }
  if (workspaceKindOf(work) !== 'work') throw new Error(`refused: ${work.name} is not a Work workspace; a link starts from a job`)
  let code = { host: params.code.host, workspaceId: params.code.workspaceId, linkId: params.code.linkId ?? null, name: params.code.name ?? params.code.workspaceId }
  if (code.host === ctx.host) {
    const local = host.workspaces().find((w) => w.id === code.workspaceId)
    if (!local) throw new Error(`unknown workspace: ${code.workspaceId}`)
    if (workspaceKindOf(local) === 'work') throw new Error(`refused: ${local.name} is a Work workspace; a job links to code workspaces`)
    code = { ...code, linkId: local.linkId ?? null, name: local.name }
  }
  const pair = { workHost: ctx.host, workWorkspaceId: work.id, codeHost: code.host, codeWorkspaceId: code.workspaceId, codeLinkId: code.linkId }
  if (params.linked) addLink(ctx.db, { ...pair, workName: work.name, workSector: work.sector ?? null, codeName: code.name })
  else dropLink(ctx.db, pair)
  return { links: allLinks(ctx.db) }
}

export const links: WorkModule = {
  id: 'links',
  ensure: ensureLinksRows,
  async handle(req, ctx, by) {
    switch (req.method) {
      case 'work.links.list':
        if (req.params?.refresh) await pullLinks(ctx)
        return handled({ links: allLinks(ctx.db) } satisfies LinksAnswer)
      case 'work.links.set':
        return handled(await setLink(ctx, req.params, by))
    }
    return NOT_HANDLED
  },
  start(ctx) {
    const off = onLinksChange(() => ctx.push({ push: 'work.links', links: allLinks(ctx.db) }))
    let offReach: (() => void) | undefined
    try {
      offReach = hostReadOf(ctx)?.onReach?.((from) => void pullLinks(ctx, from))
    } catch (err) {
      ctx.log(`links: no word of hosts coming back (${err instanceof Error ? err.message : String(err)}); the pull runs on its period`)
    }
    const first = setTimeout(() => void pullLinks(ctx), 10_000)
    const every = setInterval(() => void pullLinks(ctx), LINKS_PULL_MS)
    first.unref?.()
    every.unref?.()
    return () => {
      off()
      offReach?.()
      clearTimeout(first)
      clearInterval(every)
    }
  },
  workspaceRemoved(id, ctx) {
    dropWorkspace(ctx.db, ctx.host, id)
  }
}
