import type { ServicePart } from '../parts'
import { lendTo } from './lend'
import { Links } from './links'
import { Straight } from './straight'

/** The links between servers (docs/agents/servers.md "11. Links between servers"). */
const links = new WeakMap<object, Links>()
const straight = new WeakMap<object, Straight>()

export const pairsPart: ServicePart = {
  id: 'pairs',
  methods: ['servers.pairs.add', 'servers.pairs.test', 'servers.pairs.remove'],
  handlers: {
    'servers.pairs.add': (p, call, svc) => links.get(svc)!.add(p, call),
    'servers.pairs.test': ({ id }, { signal }, svc) => links.get(svc)!.test(id, signal),
    'servers.pairs.remove': ({ id, anyway }, _call, svc) => links.get(svc)!.remove(id, anyway)
  },
  start(svc) {
    const mine = new Links(svc)
    links.set(svc, mine)
    straight.set(svc, new Straight(svc, lendTo))
    return () => mine.stop()
  },
  leaving: async (serverId, svc) => links.get(svc)?.leaving(serverId),
  straight: async (fromId, toId, by, svc) => (await straight.get(svc)?.way(fromId, toId, by)) ?? null
}
/** The clock's round, for a test that does not wait a minute. */
export const linksOf = (svc: object): Links | undefined => links.get(svc)
