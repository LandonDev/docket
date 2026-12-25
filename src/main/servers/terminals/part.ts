import type { ServicePart, ServiceCtx } from '../parts'
import { Terminals } from './terminals'

const made = new WeakMap<ServiceCtx, Terminals>()
const of = (svc: ServiceCtx): Terminals => {
  let t = made.get(svc)
  if (!t) made.set(svc, (t = new Terminals(svc)))
  return t
}

/** The terminal stream's: shells, their kept screens, viewers and who drives (docs/agents/servers.md "4. Terminal stream"). */
export const terminalsPart: ServicePart = {
  id: 'terminals',
  methods: [
    'servers.terminal.open',
    'servers.terminal.attach',
    'servers.terminal.drive',
    'servers.terminal.rename',
    'servers.terminal.text',
    'servers.terminal.type',
    'servers.terminal.close'
  ],
  handlers: {
    'servers.terminal.open': (p, { by, signal }, svc) => of(svc).open(p, by, signal),
    'servers.terminal.attach': (p, _call, svc) => of(svc).attach(p.terminalId, !!p.drive),
    'servers.terminal.drive': (p, { by }, svc) => of(svc).drive(p.terminalId, p.stream, p.take, by),
    'servers.terminal.rename': (p, _call, svc) => of(svc).rename(p.terminalId, p.title),
    'servers.terminal.text': (p, _call, svc) => of(svc).text(p.terminalId, p.lines ?? 0),
    'servers.terminal.type': (p, { by }, svc) => of(svc).type(p.terminalId, p.text, by),
    'servers.terminal.close': (p, _call, svc) => of(svc).close(p.terminalId)
  },
  start: (svc) => {
    const t = of(svc)
    return () => t.stop()
  }
}
