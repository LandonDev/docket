import { actingCaps, bareLocal, type Principal } from '@shared/capabilities'
import { parseWorkspaceWorkSettings } from '@shared/work'
import type { Fold } from '@shared/contract-work-home'
import { foldedHere } from '../../jobAuthority'
import { mustBePerson } from '../../ownerAccess'
import type { WorkDeps } from '../ctx'
import type { WorkCtx } from '../modules'
import { allLinks, linksChanged } from '../links/store'
import { tellCodeHost } from '../links'
import { outboxHostOf } from '../outbox/ctx'
import { listRules } from '../rules/store'

export function localOwner(deps: WorkDeps, by: Principal): void {
  // His own window there: never a thread's socket, and never one that proved nothing (localCaller.ts).
  if (by.kind !== 'local' || by.thread !== undefined || bareLocal(by) || !deps.homeRoute?.ownHost?.())
    throw new Error('Use your own window on the computer with the second copy.')
  mustBePerson({ kind: by.kind, caps: actingCaps(by) }, 'admin')
}

export function previous(ctx: WorkCtx, deps: WorkDeps, id: string) {
  if (!foldedHere(ctx.db, id)) throw new Error('This computer has no folded copy of that project.')
  const { addons } = deps
  return {
    addons: addons?.list().filter(row => row.workspaceId === id && addons.previousAddon(row))
      .map(({ id, name }) => ({ id, name })) ?? [],
    settings: parseWorkspaceWorkSettings(deps.store.getWorkspaceWorkSettings(id)),
    rules: listRules(ctx.db, id),
    grants: outboxHostOf(ctx)!.store.grants({ workspaceId: id, all: true })
  }
}

// No await between the last owner/claim checks and the local handover.
// Nothing calls workspaceRemoved. The old settings, grants and rules stay in
// their stores, where the stand-in checks suppress them on every use.
export function foldCopy(ctx: WorkCtx, deps: WorkDeps, target: Fold) {
  const { workspaceId, sector, home } = target
  const { db } = deps
  const outbox = outboxHostOf(ctx)
  if (!outbox) throw new Error('Open the outbox on this computer before folding this copy.')
  const hosts = new Set(allLinks(db).filter(l => l.workHost === ctx.host && l.workWorkspaceId === workspaceId).map(l => l.codeHost))
  db.exec('SAVEPOINT fold_copy')
  try {
    outbox.outbox.handOver(workspaceId)
    const write = db.prepare("UPDATE workspaces SET home=? WHERE id=? AND sector=? AND kind='work' AND home IS NULL")
      .run(home, workspaceId, sector)
    if (write.changes !== 1) throw new Error('The second copy changed. Check the project again.')
    db.prepare('INSERT INTO work_folded_jobs(workspace,computer) VALUES (?,?)').run(workspaceId, ctx.host)
    db.exec('RELEASE fold_copy')
  } catch (err) {
    db.exec('ROLLBACK TO fold_copy; RELEASE fold_copy')
    throw err
  }
  deps.registry.jobFolded(workspaceId)
  ctx.push({ push: 'work.outbox.auto', workspaceId, on: false }, { need: 'read' })
  outbox.outbox.changed(null)
  linksChanged()
  for (const host of hosts) tellCodeHost(ctx, host)
}
