import type { ServicePart, ServiceCtx } from '../parts'
import { browseHandlers, Listings } from './browse'
import { changeHandlers } from './change'
import { HostAsks } from './computerSide'
import { editHandlers, Opened } from './edit'
import { Queue, transferHandlers } from './queue'

interface Kept {
  listings: Listings
  opened: Opened
  asks: HostAsks
  queue: Queue
}
const kept = new WeakMap<ServiceCtx, Kept>()
const of = (svc: ServiceCtx): Kept => {
  let k = kept.get(svc)
  if (!k) {
    const asks = new HostAsks()
    kept.set(svc, (k = { listings: new Listings(), opened: new Opened(), asks, queue: new Queue(svc, asks) }))
  }
  return k
}

/** The files engine's: SFTP and transfers (docs/agents/servers.md "5. Files engine"). */
export const filesPart: ServicePart = {
  id: 'files',
  methods: [
    'servers.files.list',
    'servers.files.stat',
    'servers.files.find',
    'servers.files.space',
    'servers.files.read',
    'servers.files.write',
    'servers.files.change',
    'servers.transfers.start',
    'servers.transfers.act'
  ],
  handlers: { ...browseHandlers((svc) => of(svc).listings), ...editHandlers((svc) => of(svc).opened), ...changeHandlers, ...transferHandlers((svc) => of(svc).queue) },
  start: (svc) => {
    const k = of(svc)
    k.queue.begin()
    return async () => {
      k.listings.close()
      k.opened.clear()
      await k.queue.end()
    }
  },
  stream: (ask, svc) => of(svc).asks.take(ask)
}
