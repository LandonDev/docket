import type { LifeosJwtAnswer, LifeosStatus } from '@shared/contract-work-lifeos'
import { handled, NOT_HANDLED, workspaceKindOf } from '@shared/work'
import type { WorkModule } from '../modules'
import { lifeosHostOf } from './ctx'
import { builtInSector } from '@shared/work/sectors'
import { bindingMatches, ensureBindings, saveBinding } from './bindings'
import { requireScreen } from './directory'
import { lifeosHealth } from './health'
import { ensureKeysTable } from './keys'
import { ensureLinksTable } from './links'
import { LifeosUnavailable } from './session'
import { lifeosMentions } from './mentions'
import { personPageTool } from './people'
import { linksOfCode, SECTOR_FROM_LINKS } from '../links/rule'
import { allLinks } from '../links/store'

/**
 * The lifeos pillar's server module (docs/agents/work-lifeos.md): its two
 * tables, the `work.lifeos.*` methods a screen calls, and the `work.lifeos`
 * push. The connection itself is the context's part (ctx.ts).
 */
export const lifeos: WorkModule = {
  id: 'lifeos',
  mentions: lifeosMentions,
  // A person's page, as the People view draws it (people.ts): read-only, in the thread's own sector.
  tools: () => [personPageTool],
  health: lifeosHealth,
  ensure(db) {
    ensureBindings(db)
    ensureKeysTable(db)
    ensureLinksTable(db)
  },
  async handle(req, ctx, by) {
    if (!req.method.startsWith('work.lifeos.')) return NOT_HANDLED
    const host = lifeosHostOf(ctx)
    if (!host) throw new Error('work: lifeos did not start on this host')
    const withCode = by.caps.includes('admin')
    const status = (): LifeosStatus => host.status(withCode)
    switch (req.method) {
      case 'work.lifeos.status':
        return handled(status())
      case 'work.lifeos.pairStart':
        return handled(await host.session.pairStart(req.params?.name))
      case 'work.lifeos.pairCancel':
        host.session.pairCancel()
        return handled(status())
      case 'work.lifeos.setToken':
        await host.session.setToken(req.params.token.trim())
        return handled(status())
      case 'work.lifeos.signOut':
        await host.session.signOut()
        return handled(status())
      case 'work.lifeos.sectors': {
        requireScreen(by, 'approve')
        if (!ctx.enabled()) throw new Error('Work is off')
        const answer = await host.directory.read(true)
        requireScreen(by, 'approve')
        if (answer.ok && !by.caps.includes('admin')) {
          return handled({
            ok: true as const,
            value: {
              ...answer.value,
              canManage: false,
              revision: null,
              rows: answer.value.rows.filter(r => r.archivedAt === null)
            }
          })
        }
        return handled(answer)
      }
      case 'work.lifeos.sectors.apply':
        requireScreen(by, 'admin')
        if (!ctx.enabled()) throw new Error('Work is off')
        return handled(await host.directory.apply(req.params))
      case 'work.lifeos.jwt': {
        const sector = req.params?.sector
        try {
          const version = req.params?.sectorVersion
          if (version) {
            requireScreen(by, 'approve')
            const account = req.params?.account
            const directory = await host.directory.read()
            if (!account || !directory.ok || !host.directory.current(account) ||
              (sector && !directory.value.rows.some(r => r.key === sector && r.archivedAt === null)))
              throw new Error('LifeOS sector unavailable')
          }
          const { jwt, expiresAt } = await host.session.jwt(sector ? [sector] : undefined, version)
          return handled({ ok: true, jwt, expiresAt, url: host.url } satisfies LifeosJwtAnswer)
        } catch (err) {
          if (err instanceof LifeosUnavailable) return handled({ ok: false, state: err.state } satisfies LifeosJwtAnswer)
          throw err
        }
      }
      case 'work.lifeos.link': {
        const { workspaceId, sector, account, expectedSector } = req.params
        const workspace = host.workspaces().find((w) => w.id === workspaceId)
        if (!workspace) throw new Error(`unknown workspace: ${workspaceId}`)
        // A Work workspace's sector is its fence, set when it is made (workspace.create {kind: 'work'}).
        if (workspaceKindOf(workspace) === 'work') throw new Error("refused: a Work workspace's sector is set when it is made")
        // A linked code workspace's sectors are its jobs' (docs/agents/workspace-links.md).
        if (linksOfCode(allLinks(ctx.db), { host: ctx.host, workspaceId, linkId: workspace.linkId ?? null }).length) throw new Error(SECTOR_FROM_LINKS)
        // Its add-ons, and so its key, live on that host: the link is made there.
        const home = host.homeOf(workspaceId)
        if (home) throw new Error(`refused: this workspace's add-ons live on ${home}; link it there`)
        const before = workspace.sector ?? null
        const custom = (sector && !builtInSector(sector)) || (before && !builtInSector(before))
        let check: (() => void) | undefined
        if (custom || account) {
          requireScreen(by, 'admin')
          if (!ctx.enabled() || !account) throw new Error(`LifeOS has no sector ${sector} for this account`)
          if (before && !builtInSector(before) && !bindingMatches(ctx.db, workspaceId, before, account))
            throw new Error('This sector belongs to another account.')
          check = await host.directory.active(account, sector)
          requireScreen(by, 'admin')
          check()
        } else if (sector && host.session.connected() && !(await host.validSector(sector))) throw new Error(`LifeOS has no sector ${sector}`)
        const now = host.workspaces().find(w => w.id === workspaceId)
        if (!now || workspaceKindOf(now) === 'work' || host.homeOf(workspaceId) ||
          linksOfCode(allLinks(ctx.db), { host: ctx.host, workspaceId, linkId: now.linkId ?? null }).length ||
          (now.sector ?? null) !== before && (now.sector ?? null) !== sector ||
          expectedSector !== undefined && expectedSector !== before && before !== sector)
          throw new Error('Workspace access changed. Review the sector again.')
        if ((now.sector ?? null) !== sector) {
          host.setSector(workspaceId, sector)
          saveBinding(ctx.db, workspaceId, sector, account)
        }
        await host.reconcile()
        check?.()
        return handled(status())
      }
    }
    return NOT_HANDLED
  },
  start(ctx) {
    const host = lifeosHostOf(ctx)
    if (!host) return () => {}
    let last = ''
    const off = host.onStatus(() => {
      // Never the pairing code: a read key sees every push. A screen with admin reads the code from status.
      const status = host.status(false)
      const json = JSON.stringify(status)
      if (json === last) return
      last = json
      ctx.push({ push: 'work.lifeos', status })
    })
    return off
  },
  sessionsRemoved(ids, ctx) {
    lifeosHostOf(ctx)?.links.dropSessions(ids)
  },
  workspaceRemoved(_id, ctx) {
    void lifeosHostOf(ctx)?.reconcile()
  }
}
