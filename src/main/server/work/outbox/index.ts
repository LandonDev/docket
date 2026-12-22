import { holdsGuest, maskDeep } from '@shared/work/guestChip'
import { readFile } from 'node:fs/promises'
import type { AddonRow } from '@shared/contract-addons'
import type { FileAct } from '@shared/contract-work-files'
import type { OutboxItem, ToolRulesCard } from '@shared/contract-work-outbox'
import { handled, NOT_HANDLED } from '@shared/work'
import type { Caller, WorkCtx, WorkModule } from '../modules'
import { mustBePerson, NOT_A_PERSON, person } from './person'
import { outboxHostOf, type OutboxHost } from './ctx'
import { OUTBOX_TELLS } from './tells'
import { ensureResults, resultsOf } from './results'
import { rulesCard, setRules } from './rules'
import { ensureEarnedTables } from './earned'
import { ensureSaidTable } from './confirmed'
import { ensureOutboxTables } from './store'
import { PRIVATE_CHANGE, PRIVATE_CHANGE_KINDS, PRIVATE_ERROR, summaryFor } from './words'
import { PRIVATE_EFFECT } from './effects'
import { pressesFor } from '../files/policy'
import { outboxMentions } from './mentions'
import { ensureRequestTables, requestTools } from './requests'

/**
 * The outbox pillar's server module (docs/agents/work-outbox.md): the
 * hold's tables and the `work.outbox.*` methods a screen calls. The hold
 * itself (the catch, the kinds, the press) is the context's part (ctx.ts).
 *
 * Every method that decides something is a person's: the socket's gate has
 * already checked `approve` or `admin` (contract-work-outbox.ts), and a
 * thread's own call (`kind: 'model'`) is refused here whatever it carries.
 * No tool of any thread reaches these methods.
 */

export { NOT_A_PERSON } from './person'

/** The add-ons a Work thread can reach: a Work workspace's own, Work Chats', and the global ones (marked for Work or not, so he can mark one). */
function workAddons(host: OutboxHost, q: { addonId?: string; workspaceId?: string } = {}): AddonRow[] {
  const all = host.addons?.list() ?? []
  return all.filter((row) => {
    if (q.addonId && row.id !== q.addonId) return false
    if (q.workspaceId !== undefined && row.workspaceId !== q.workspaceId && row.workspaceId !== null) return false
    return row.workspaceId === null || host.isWorkScope(row.workspaceId)
  })
}

/** How many add-on tools a Work thread can reach have no rule that stands: of each workspace's own rows, and of the global rows some workspace here has (marked for every job, or on for it by his switch or grant). */
export function unreviewedCount(host: OutboxHost): number {
  if (!host.addons) return 0
  let n = 0
  for (const row of workAddons(host)) {
    if (!row.enabled) continue
    const card = rulesCard(host.store, host.addons, row, host.mcpUrl())
    if (row.workspaceId === null && !card.forWork && !host.servers.reached(row)) continue
    n += card.unreviewed
  }
  return n
}

/**
 * An item as this caller may see it: a held change to a file others can open says only that it waits, with no
 * payload, to a caller that is not his press (a read or operate key), as the Outbox's own push goes only to `approve`.
 */
export function seenBy(by: Caller, item: OutboxItem): OutboxItem {
  // A guest link's address in a held mail (one Send later filled) is his press's screens' alone: a read key gets its chip.
  if (!pressesFor(by) && holdsGuest(item)) item = maskDeep(item)
  // Who wrote back, and their first line, is a read of his mail: his press's screens alone get it.
  if (!pressesFor(by) && item.replied) {
    const { replied: _replied, ...rest } = item
    item = rest
  }
  if (pressesFor(by) || !PRIVATE_CHANGE_KINDS.has(item.kind)) return item
  const error = item.error ? PRIVATE_ERROR : null
  // A Files act keeps the things it names as they are (a reader draws its card from them), less the name it would give.
  if (item.kind === 'file.act') {
    const p = item.payload as FileAct
    // What its card draws, and nothing else: no refs, no digest, no operation id, no versions, no name it would give.
    const card = { verb: p.verb, request: { ...(p.request.kind ? { kind: p.request.kind } : {}) }, things: p.things.map((t) => ({ name: t.name })), from: p.from, ...(p.into ? { into: { place: p.into.place, name: p.into.name, trail: p.into.trail } } : {}), audience: p.audience }
    return { ...item, ...hidden(item), summary: summaryFor(item), error, payload: card, result: item.result ? { summary: item.state === 'sent' ? item.result.summary : PRIVATE_CHANGE } : null }
  }
  return { ...item, ...hidden(item), summary: summaryFor(item), error, payload: null, result: item.result ? { summary: item.result.summary } : null }
}

/** What a private change says outside his press: the plain effect, no first words, no reason that could quote the file. */
const hidden = (item: OutboxItem): Partial<OutboxItem> => ({
  effect: PRIVATE_EFFECT,
  ...(item.changed ? { changed: { at: item.changed.at, by: item.changed.by } } : {}),
  ...(item.reason ? { reason: PRIVATE_CHANGE } : {})
})

/** A computer act's picture, read for one item: the list never carries it. */
async function withPicture(host: OutboxHost, item: OutboxItem): Promise<OutboxItem> {
  if (item.kind !== 'computer.act' || item.ref.at !== 'host') return item
  const path = (host.store.get(item.ref.id)?.payload as { picture?: { path?: string } | null } | null)?.picture?.path
  if (!path) return item
  try {
    const data = (await readFile(path)).toString('base64')
    const payload = item.payload as { picture: object }
    return { ...item, payload: { ...payload, picture: { ...payload.picture, data } } }
  } catch {
    return item
  }
}

function mustResults(ctx: WorkCtx) {
  const results = resultsOf(ctx)
  if (!results) throw new Error('work: results did not start on this host')
  return results
}

function hostOf(ctx: WorkCtx): OutboxHost {
  const host = outboxHostOf(ctx)
  if (!host) throw new Error('work: outbox did not start on this host')
  return host
}

export const outbox: WorkModule = {
  id: 'outbox',
  mentions: outboxMentions,
  tells: OUTBOX_TELLS,
  // Read the Outbox and ask for his press: nothing a thread calls here performs anything (requests.ts).
  tools: () => requestTools(),
  ensure(db) {
    ensureOutboxTables(db)
    ensureRequestTables(db)
    // Offers are a shortcut: a fault in their tables never takes the Outbox down with it.
    try {
      ensureEarnedTables(db)
    } catch {
      // the Outbox runs without offers (outbox.ts reads them under try)
    }
    ensureResults(db)
    // What LifeOS says of a sent act is words alone: a fault in its table never takes the Outbox down.
    try {
      ensureSaidTable(db)
    } catch {
      // the Outbox says Sent as it did (confirmed.ts reads under try)
    }
  },
  async handle(req, ctx, by, signal) {
    if (!req.method.startsWith('work.outbox.') && !req.method.startsWith('work.addons.')) return NOT_HANDLED
    const host = hostOf(ctx)
    const box = host.outbox
    switch (req.method) {
      case 'work.outbox.list': {
        const listed = box.list(req.params ?? {})
        return handled({ ...listed, items: listed.items.map((item) => seenBy(by, item)) })
      }
      case 'work.outbox.get': {
        const item = seenBy(by, await withPicture(host, await box.get(req.params.ref)))
        // The detail's one ask: its thread's Results ride with the act (`results: true`), where this host keeps them.
        const results = req.params.results && item.sessionId ? resultsOf(ctx)?.list({ sessionId: item.sessionId }) : undefined
        return handled(results ? { ...item, results } : item)
      }
      case 'work.outbox.send':
        mustBePerson(by, 'approve')
        return handled(await box.send(req.params.ref, { ...(req.params.rev !== undefined ? { rev: req.params.rev } : {}), ...(req.params.again ? { again: true } : {}), ...(req.params.many ? { many: true } : {}), ...(req.params.via ? { via: req.params.via } : {}), by: person(by) }))
      case 'work.outbox.discard':
        mustBePerson(by, 'approve')
        return handled(await box.discard(req.params.ref, person(by), { ...(req.params.reason ? { reason: req.params.reason } : {}), ...(req.params.via ? { via: req.params.via } : {}), ...(req.params.rev !== undefined ? { rev: req.params.rev } : {}) }))
      case 'work.outbox.decide': {
        mustBePerson(by, 'approve')
        // His Send on a thread's request card names only the receipts the card drew (requests.ts `answer`).
        if (req.params.request !== undefined) {
          if (!req.params.receipts?.length || req.params.items) throw new Error('refused: a press on a request names its receipts, and nothing else')
          await host.requests.answer(req.params.request, req.params.receipts, person(by), req.params.discard ?? [], req.params.now ?? [])
          return handled({ request: host.requests.get(req.params.request, by) })
        }
        if (!req.params.items?.length) throw new Error('refused: name the items of this press')
        return handled({ results: (await box.decide(req.params.items, { by: person(by), ...(req.params.via ? { via: req.params.via } : {}), ...(req.params.many ? { many: true } : {}) })).map((r) => (r.item ? { ...r, item: seenBy(by, r.item) } : r)) })
      }
      case 'work.outbox.requests':
        mustBePerson(by, 'approve')
        return handled({ requests: host.requests.open(req.params ?? {}).map((r) => host.requests.get(r.id, by)) })
      case 'work.outbox.request.get':
        mustBePerson(by, 'approve')
        return handled(host.requests.get(req.params.id, by))
      case 'work.outbox.request.view':
        mustBePerson(by, 'approve')
        return handled(host.requests.viewRow(req.params.id, req.params.ref, by))
      case 'work.outbox.decline':
        mustBePerson(by, 'approve')
        return handled(host.requests.decline(req.params.request, person(by)))
      case 'work.outbox.cancelSend':
        mustBePerson(by, 'approve')
        return handled(await box.cancelSend(req.params.ref, req.params.rev !== undefined ? { rev: req.params.rev } : {}))
      case 'work.outbox.sendNow':
        mustBePerson(by, 'approve')
        return handled(await box.sendScheduledNow(req.params.ref, req.params.rev !== undefined ? { rev: req.params.rev } : {}))
      case 'work.outbox.undoSend': {
        mustBePerson(by, 'approve')
        const back = await box.undoSend(req.params.ref)
        return handled(back.item ? { ...back, item: seenBy(by, back.item) } : back)
      }
      case 'work.outbox.askAgain':
        mustBePerson(by, 'approve')
        return handled(await box.askAgain(req.params.ref, person(by)))
      case 'work.outbox.edit':
        mustBePerson(by, 'approve')
        return handled(await box.edit(req.params.ref, req.params.payload, req.params.rev))
      case 'work.outbox.grant':
        mustBePerson(by, 'admin')
        return handled(await box.grant(req.params.from, req.params.matcher, { ...(req.params.label ? { label: req.params.label } : {}), ...(req.params.routine ? { routine: true } : {}) }))
      case 'work.outbox.grants':
        return handled({ grants: host.store.grants({ ...(req.params?.workspaceId ? { workspaceId: req.params.workspaceId } : {}), ...(req.params?.all ? { all: true } : {}) }) })
      case 'work.outbox.ungrant':
        mustBePerson(by, 'admin')
        return handled(box.ungrant(req.params.id))
      // Grants he has earned (earned.ts): read, taken and dismissed only by a person, like the grant itself.
      case 'work.outbox.offers':
        mustBePerson(by, 'approve')
        return handled({ offers: box.offers(req.params ?? {}) })
      case 'work.outbox.takeOffer':
        mustBePerson(by, 'admin')
        return handled(await box.takeOffer(req.params.id))
      case 'work.outbox.dismissOffer':
        mustBePerson(by, 'admin')
        return handled(box.dismissOffer(req.params.id))
      case 'work.addons.list':
        mustBePerson(by, 'admin')
        return handled({ servers: host.servers.list(req.params.workspaceId, by), ...host.servers.own(req.params.workspaceId, by) })
      case 'work.addons.set': {
        mustBePerson(by, 'admin')
        const { workspaceId, own, fence, hold } = req.params
        host.servers.set(workspaceId, { ...(own ? { own } : {}), ...(fence !== undefined ? { fence } : {}), ...(hold !== undefined ? { hold } : {}) }, by)
        box.changed(null)
        return handled(host.servers.own(workspaceId, by))
      }
      case 'work.addons.propose':
        mustBePerson(by, 'admin')
        return handled({ proposals: await host.servers.propose(req.params.workspaceId, req.params.addonId, by, signal) })
      case 'work.addons.grant':
      case 'work.addons.revoke': {
        mustBePerson(by, 'admin')
        const granted = req.method === 'work.addons.grant'
        host.servers.change(req.params.workspaceId, req.params.addonId, granted, by)
        box.changed(null)
        return handled({ granted })
      }
      case 'work.outbox.rules': {
        if (!host.addons) return handled({ addons: [] })
        const cards: ToolRulesCard[] = workAddons(host, req.params ?? {}).map((row) => rulesCard(host.store, host.addons!, row, host.mcpUrl()))
        return handled({ addons: cards })
      }
      case 'work.outbox.setRules': {
        mustBePerson(by, 'admin')
        if (by.fromThread) throw new Error(NOT_A_PERSON)
        const row = host.addons?.get(req.params.addonId)
        if (!row || !host.addons) throw new Error(`no add-on ${req.params.addonId} on this host`)
        const card = rulesCard(host.store, host.addons, row, host.mcpUrl())
        if (card.lifeos) throw new Error("refused: LifeOS's tools are not set here; its key cannot send and LifeOS holds its own drafts")
        host.store.requireHome(row.workspaceId)
        setRules(host.store, host.addons, row, req.params.rules, person(by))
        box.changed(null)
        return handled(rulesCard(host.store, host.addons, row, host.mcpUrl()))
      }
      case 'work.outbox.setForWork': {
        mustBePerson(by, 'admin')
        if (by.fromThread) throw new Error(NOT_A_PERSON)
        const row = host.addons?.get(req.params.addonId)
        if (!row || !host.addons) throw new Error(`no add-on ${req.params.addonId} on this host`)
        if (row.workspaceId !== null) throw new Error('refused: only a global add-on is marked for Work; a workspace add-on is already its workspace\'s')
        host.setForWork(row.id, req.params.forWork)
        box.changed(null)
        return handled(rulesCard(host.store, host.addons, row, host.mcpUrl()))
      }
      // His "Approve everything automatically", per job (outbox.ts `setAuto`): read by any window, flipped by his press alone.
      case 'work.outbox.auto':
        return handled({ workspaces: host.store.autoList() })
      case 'work.outbox.setAuto': {
        mustBePerson(by, 'approve')
        const { workspaceId, on, shown } = req.params
        if (!host.isWorkScope(workspaceId)) throw new Error('refused: approving automatically is set on a job of this computer')
        const result = box.setAuto(workspaceId, on, person(by), shown)
        // A thread's open card there folds: its items go as they are held.
        if (result.on) host.requests.autoOn(workspaceId)
        ctx.push({ push: 'work.outbox.auto', workspaceId, on: result.on }, { need: 'read' })
        return handled(result)
      }
      // Results (milestone 14, work/outbox/results.ts)
      case 'work.outbox.results':
        return handled({ results: mustResults(ctx).list(req.params) })
      case 'work.outbox.undo':
        mustBePerson(by, 'approve')
        return handled(await mustResults(ctx).undo(req.params.id, signal ?? new AbortController().signal, req.params.shown))
    }
    return NOT_HANDLED
  },
  start(ctx) {
    const host = outboxHostOf(ctx)
    if (!host) return () => {}
    // A request's notice once carried his quote; told again now, the ledger keeps the words without it.
    host.requests.retell()
    // One push per change, to the keys that may decide: a held item names recipients and text a read-only key should not get unasked.
    let last = ''
    return host.outbox.onChange((item) => {
      const waiting = host.outbox.waiting()
      const unreviewed = unreviewedCount(host)
      const failed = host.outbox.failed()
      const key = JSON.stringify([waiting, unreviewed, failed, item?.ref ?? null, item?.state ?? null, item?.updatedAt ?? null, item?.lifeos ?? null])
      if (key === last) return
      last = key
      ctx.push({ push: 'work.outbox', waiting, unreviewed, failed, ...(item ? { item: light(item) } : {}) }, { need: 'approve' })
    })
  },
  preamble(scope, o) {
    // What a held answer means, and when a thread may ask for his press, said once where every Work thread reads it.
    // In his own plain thread only an add-on the job owns is held (catch.ts `ownedByJob`): the rest run as they did there.
    return scope
      ? 'A tool that answers "Held as item N" has put the act in the owner\'s Outbox. ' +
          `${o?.plain ? "Of this thread's add-ons only the ones a job owns are held (addon_list says where each is from): one of those" : 'An add-on'} whose tools the owner has not reviewed yet holds every call: name that add-on in your report and do not retry. ` +
          "Held items wait for the owner's press. Whenever something waits on him and he is in the conversation, call outbox_request with every item that waits, in the order they must run: he approves them on a card in this thread. It needs no words of his; never ask him to phrase a command, list numbers or go to the Outbox. It only asks: nothing goes until his press on the card."
      : null
  },
  sessionsRemoved(ids, ctx) {
    const host = outboxHostOf(ctx)
    if (!host) return
    host.forget(ids)
    // A mail LifeOS was to send at his time is taken back from LifeOS first (outbox.ts `cancelForRemoval`).
    void host.outbox.cancelForRemoval(host.store.scheduledLifeosOf({ sessionIds: ids }), 'The thread that made this was deleted.')
    host.store.closeSessions(ids, 'The thread that made this was deleted.')
    host.requests.sessionsRemoved(ids)
  },
  workspaceRemoved(id, ctx) {
    const host = outboxHostOf(ctx)
    if (!host) return
    void host.outbox.cancelForRemoval(host.store.scheduledLifeosOf({ workspaceId: id }), 'The workspace this belonged to was deleted.')
    host.store.closeWorkspace(id, 'The workspace this belonged to was deleted.')
    ctx.db.prepare('DELETE FROM work_addon_grants WHERE workspace_id=?').run(id)
    host.store.removeWorkspaceGrants(id)
    host.store.setAuto(id, false, 'host')
    host.earned.dropWorkspace(id)
  }
}

/** An item as a push carries it: a computer act without its picture's bytes, a mail without its HTML body. */
function light(item: OutboxItem): OutboxItem {
  const payload = item.payload as { message?: { html?: string } } | null
  if (item.kind === 'mail.send' && payload?.message && typeof payload.message === 'object') return { ...item, payload: { ...payload, message: { ...payload.message, html: '' } } }
  return item
}
