import { describe, expect, it } from 'vitest'
import { ClientRequestSchema } from './contract'
import { SERVERS_METHODS } from './contract-servers'
import { DEVICE_METHODS, METHOD_CAPABILITY, allows, capabilityRefusal, normalizeCaps, opensPeerLink, principalCaps, requiredCapability, LOCAL_PRINCIPAL } from './capabilities'
import { pillarOfMethod } from './work/wire'

const methods = (ClientRequestSchema.options as { shape: { method: { value: string } } }[]).map(
  (o) => o.shape.method.value
)
// A Work pillar's own methods (`work.<pillar>.*`) are not listed below: each pillar's contract file
// names their capabilities and contract-work.test.ts holds them to Work's rules, so a pillar adds a
// method without editing this file. A pillar's bridge methods (`app.work<Pillar>*`) are `app.*` and
// so local, as the list below already says.
const withCap = (cap: string): string[] =>
  Object.entries(METHOD_CAPABILITY)
    .filter(([m, c]) => c === cap && !(m.startsWith('work.') && pillarOfMethod(m)))
    .map(([m]) => m)
    .sort()

describe('METHOD_CAPABILITY', () => {
  it('covers every contract method exactly once', () => {
    expect(Object.keys(METHOD_CAPABILITY).sort()).toEqual([...methods].sort())
  })
  it('keeps the host-process and bridge methods local-only', () => {
    expect(withCap('local')).toEqual(
      [
        ...methods.filter((m) => m.startsWith('app.')),
        // A press on the list of what he asked for is his own window's on this computer; no key makes one (server/askList.ts)
        'askList.press',
        'stall.report',
        'work.home.fold',
        'work.home.removeAddon',
        'work.home.previous',
        'work.standIn.remove',
        'deploy.master',
        'dap.connect',
        'lsp.ensure',
        'lsp.status',
        'idea.eula',
        'idea.acceptEula',
        'idea.checkUpdate',
        'fim.complete',
        // Saved hosts and their keys never leave this machine (thread K1).
        ...methods.filter((m) => m.startsWith('remote.environments.')),
        // Where sign-ins are handed to, and a sync on demand, are this machine's to decide (thread V).
        'accounts.sync',
        // The giver moves only by the box's own say (contract-devices.ts).
        'devices.setGiver',
        // Whose id a registration is, and the switch that refuses a second machine (contract-macbridge.ts).
        ...methods.filter((m) => m.startsWith('identity.') && !m.startsWith('identity.replace.')),
        // A copy's read on the sending computer and his press on a held copy (lane N6, shared/copyThere.ts).
        'copy.read',
        'copy.held',
        'copy.decide',
        'devices.computers',
        'devices.computer',
        'devices.setKind',
        'devices.setOpen',
        'devices.setWatch',
        'devices.setAccounts',
        // His press in the giver's window: a full key's computer swapped for a managed one (devices/rekey.ts).
        'devices.managed',
        // The setup link's windows: the giver's dialog and notice, the new computer's steps (docs/agents/pc-setup.md).
        ...methods.filter((m) => m.startsWith('devices.setup.')),
        // A proof's seam (isolated instances only): a computer given without the setup link.
        'devices.proof',
        'accounts.setHome',
        'accounts.delete',
        // A proof's seam (isolated instances only): a status with no harness, for the e2e's pause step.
        'session.markStatus',
        // The same, for a shell call's rows (the port forward's proof).
        'session.proofShellCall',
        // A proof's seam (isolated instances only): this host's screen and power state (contract-relay.ts).
        'presence.set',
        // The Mac bridge: a box thread's own tools (token-gated), and the Mac's decisions and policy.
        // A key may read what runs (`macBridge.activity`) and stop a command (`macBridge.stop`); asks answered from
        // afar (`macBridge.far.*`, `macBridge.asks.report`) go through the box, judged there by the caller's kind.
        ...methods.filter((m) => m.startsWith('mac.')),
        ...methods.filter(
          (m) =>
            m.startsWith('macBridge.') &&
            !m.startsWith('macBridge.thread.') &&
            !m.startsWith('macBridge.far.') &&
            !['macBridge.activity', 'macBridge.stop', 'macBridge.asks.report'].includes(m)
        ),
        // The Mac release signs and uploads from this machine (contract-host.ts).
        'host.publishStatus',
        'host.publish',
        'host.publishStop',
        'host.releaseCheckout.set',
        // This Mac's dev server forwards and their per-host switch (contract-ports.ts).
        'ports.forwards',
        'ports.setForwarding',
        // An add-on sign-in opens a browser on this machine (contract-addonGrants.ts).
        'addons.grant.signIn',
        'addons.grant.cancel',
        'computer.proofHold',
        // The computer history is pictures of the person's windows and the reads off them: this desktop's alone.
        'computer.history.read',
        'computer.history.step',
        // Who watches this machine and his Stop: the watched desktop's own sign.
        'video.watchers',
        'video.watchers.stop',
        // Settings → Computer use: this Mac's own values.
        'computer.settings.get',
        'computer.settings.set',
        'computer.verdicts.forget',
        'computer.permissions',
        'computer.service.retry',
        // Code-only updates (contract-code.ts): the pack script's word that a pack is ready, and where this Mac
        // takes code from. Code that will run here is this machine's own to name and to choose: no key may.
        'code.announce',
        'code.settings.get',
        'code.settings.set'
      ].sort()
    )
  })
  it('approve covers exactly the owner press methods', () => {
    // macBridge.thread.set lets a box thread call the Mac without a box prompt (the Mac still asks for itself).
    // The live picture and live video are the person's own to watch: a key needs approve, and a second rule
    // (video/access.ts `mayWatch`) says which caller on which host.
    expect(withCap('approve')).toEqual(
      [
        'away.set',
        'macBridge.thread.set',
        'resources.made.change',
        // his press on a picture set (resources.pictures.*, contract-resources-pictures.ts)
        'resources.pictures.edit',
        'resources.pictures.new',
        'review.override',
        // his press on one seat of one review (reviews/recipes.ts)
        'reviews.skip',
        'session.approve',
        'session.permission',
        // hiding what waits for him is his press as answering it is (needEnds.ts `needCleared`, server/needClear.ts)
        'session.clearNeed',
        // his one-time code for a code card answers it, as session.approve does
        'computer.code',
        // a run plan's Start, a round's release and a go with his message decide what starts (server/hisPress.ts)
        'runPlan.start',
        'runPlan.release',
        'runPlan.hold',
        'runPlan.sendGo',
        'computer.preview.start',
        'computer.preview.ack',
        'computer.preview.stop',
        // an ask on another of his computers, answered through the box (D1a, shared/farAsks.ts)
        'macBridge.far.list',
        'macBridge.far.decide',
        'video.open',
        'video.close',
        'video.paste',
        'video.copy',
        'video.size',
        'work.reveal',
        // What a Work thread left him: a read, held to approve so a read-only pairing (/ui, a reader key) never sees
        // what his threads hold or did. The tracker's work.projects.overview is the same, and counts as its pillar's.
        'work.threads.record',
        // What threads made for him, and his boards: only his window opens or changes them (server/needClear.ts)
        'resources.board.open', 'resources.board.edit', 'resources.board.undo', 'resources.board.make', 'resources.board.versions', 'resources.board.restore',
        // Servers: a thread's shell on the local socket reaches none of it (contract-servers.ts)
        ...SERVERS_METHODS
      ].sort()
    )
  })
  it('admin covers settings writes and remote management', () => {
    expect(withCap('admin')).toEqual(
      [
        'doctor.profile',
        'rules.set',
        // His playbook page: written by his press alone (playbook/press.ts).
        'playbook.set',
        'playbook.addLine',
        'playbook.suggestions.list',
        'playbook.suggestions.accept',
        'playbook.suggestions.dismiss',
        'defaults.set',
        // What each host runs crosses only between the hosts' main processes.
        'catalog.exchange',
        // What happens when a plan completes (plans.ts): a settings write.
        'plans.set',
        'turnpass.set',
        'review.set',
        'build.set',
        'appshots.set',
        'project.setAccounts',
        'project.setStartOn',
        'workspace.setAccounts',
        'project.setPreamble',
        // One project across hosts (shared/projectLinks.ts): the linker's stamp and the settings home's whole-bundle write.
        'catalog.link',
        'project.settings.set',
        'workspace.setPreamble',
        'workspace.setDesignSystem',
        'linear.setToken',
        // A phone's own push registration (remote.push.*) is the key's row, and a ticket for its own key what /api/ticket gives it: read.
        ...methods.filter((m) => m.startsWith('remote.') && !m.startsWith('remote.environments.') && !m.startsWith('remote.push.') && m !== 'remote.ticket'),
        // A credential moves between hosts only under an admin key (thread V).
        'accounts.pull',
        // A host's rate-limit picture crosses only between the hosts' main processes.
        'accounts.headroom',
        'devices.claimGiver',
        'devices.giver',
        'devices.challenge',
        'devices.mail',
        'devices.ack',
        'devices.ticket',
        'devices.list',
        // A computer's setup record on the box (devices/setup/run.ts): its own socket writes its own.
        'devices.run',
        // One of his own computers offers the giver a sign-in (its proved socket; the box refuses any other kind).
        'devices.offer',
        // A full key's swap: the full key claims, the new key proves and finishes (devices/rekey.ts).
        'devices.rekeyStep',
        // A peer asks this host to refresh its own accounts' usage, for the quota cooldowns across hosts.
        'accounts.refreshLocal',
        // The harness config crosses between hosts, and its status and settings are changed, only under an admin key.
        ...methods.filter((m) => m.startsWith('harness.')),
        // The harnesses' memory crosses both ways, and its status and settings are changed, only under an admin key.
        ...methods.filter((m) => m.startsWith('memory.')),
        // A host's per-file attachment limit.
        'attachment.settings.set',
        // This Mac's keep-awake setting (contract-power.ts).
        'power.settings.set',
        'away.apply',
        // Themes and models reach every computer (contract-appearance.ts).
        'appearance.set',
        'workspaceLayout.get',
        'workspaceLayout.set',
        // what he asked for crosses only between his own computers (remote/askListSync.ts)
        'askList.get',
        'askList.set',
        // A stored agent page, read by another host's main process over the peer link.
        'page.read',
        // A forwarded dev server's binding and streams, from the Mac's main process (contract-ports.ts).
        ...methods.filter((m) => m.startsWith('ports.') && m !== 'ports.forwards' && m !== 'ports.setForwarding'),
        // A thread crosses between hosts only under an admin key, judged by mayAct's move row for both ends (shared/moving.ts).
        ...methods.filter((m) => m.startsWith('session.import.') || m.startsWith('session.export.')),
        'session.move',
        'session.move.status',
        'session.move.preview',
        // The reverse RPC a Mac's main process speaks on its link to this host, and its settle report (contract-crosshost.ts).
        ...methods.filter((m) => m.startsWith('peer.')),
        'crossHost.settled',
        'crossHost.landing',
        'crossHost.status',
        'crossHost.child',
        // A thread on this host asked for by another host's main process over its link (contract-crosshost.ts).
        ...methods.filter((m) => m.startsWith('thread.')),
        // The relay (contract-relay.ts): a host's lane frames, closes and notices, over its own admin link.
        ...methods.filter((m) => m.startsWith('relay.')),
        // A deploy of this host, and its log, are asked over its link under an admin key (contract-host.ts).
        'host.deploy',
        'host.deployStatus',
        'host.log',
        'host.name.set',
        'hosts.set',
        // His kinds of review (shared/reviewBook.ts): his own press past this row (server/reviews/recipes.ts).
        'reviewRecipes.set',
        'limits.settings.set',
        // His own MCP servers (userServers.ts): which workspaces' threads start each.
        'userServers.set',
        // A host's work in progress, kept on the box (contract-wip.ts): a computer's own call, never a person's.
        'wip.put',
        // A host's running cap (contract-admission.ts): a settings write.
        'admission.set',
        'drain.settings.set',
        'host.drainNow',
        // Antigravity's Google sign-in and sign-out (contract-antigravity.ts): they change the host's accounts.
        'antigravity.signIn.start',
        'antigravity.signIn.code',
        'antigravity.signIn.cancel',
        'antigravity.signOut',
        // His name and colour for a Google account, and the path agy is looked for at (it runs as the person).
        'antigravity.account.set',
        'antigravity.path.set',
        // An agent app's update or install there (K2): his own computers' and the box's, from afar through the manage table.
        'providers.update',
        'providers.install',
        // Open on… and Copy to… another computer (lane N6): from afar the manage table judges them.
        'ui.open',
        'copy.piece',
        // Whether this Mac opens Docket at login and brings it back (keeper.ts): a login item the person owns.
        'keeper.set',
        'updates.idle.set',
        'host.update',
        'host.restart',
        // Ready for work (readiness.ts): FileVault, signing and sign-ins are his keys' to read, never a given computer's.
        'host.readiness',
        // Tools and the GitHub sign-in (contract-tools.ts, M3): from afar the manage table's rows.
        'host.tools.install',
        'host.gh.login',
        // The add-on registry and the skills store (contract-addons.ts, contract-skills.ts): a stdio add-on runs as the person.
        'addons.set',
        'addons.remove',
        'skills.set',
        // Sync now on Settings → Sync: the keepers are nudged (remote/syncBook.ts).
        'sync.now',
        // A row of sync options (shared/syncPolicy.ts): what a computer takes of the box's.
        'sync.policy.set',
        'tests.judge.set',
        'tests.reveal',
        'tests.run.remove',
        'tests.run.skip',
        'tests.run.start',
        'tests.run.stop',
        'tests.settings.set',
        'tests.tasks.remove',
        'tests.tasks.set',
        // Update all (fleet/wants.ts): a press and its cancel, and a computer's word on its own want.
        'fleet.update.run',
        'fleet.update.cancel',
        'fleet.report',
        // A Mac bridge call one of his computers sends another through the box (lane N3, remote/bridgeForward.ts).
        'bridge.forward',
        'skills.remove',
        // Add-on grants (contract-addonGrants.ts): values, a removal and the owner's refresh.
        'addons.grant.setFields',
        'addons.grant.clear',
        'addons.grant.refresh',
        // The Work switch on this host (contract-work.ts): a settings write.
        'work.set',
        'work.home.claim',
        'work.standIn.ensure',
        'work.home.release',
        'work.workspace.set',
        // Code-only updates (contract-code.ts): a host hands its packed code only to a link that holds admin,
        // the same key that may deploy it (`host.deploy`).
        'code.latest',
        'code.chunk',
        // A computer's own publish, told to the box (releaseAnnounce.ts).
        'release.announce',
        // A copy's ask to replace a computer and his answer (lane A2): a full key's, never a given computer's.
        'identity.replace.request',
        'identity.replace.state',
        'identity.replace.allow',
        'identity.replace.decline',
        // His pick of projects per computer, held on the box (lane L4, checkouts.ts).
        'checkouts.pick.set'
      ].sort()
    )
  })
})

describe('read marks', () => {
  it('are operate: a read key watches without moving the marks', () => {
    expect(METHOD_CAPABILITY['session.markRead']).toBe('operate')
    expect(METHOD_CAPABILITY['session.markUnread']).toBe('operate')
    expect(allows(normalizeCaps(['read']), 'operate')).toBe(false)
  })
  it('clearing a Needs you asks approve: a key that may not answer for him may not hide what waits for him', () => {
    expect(METHOD_CAPABILITY['session.clearNeed']).toBe('approve')
    expect(allows(normalizeCaps(['read', 'operate']), 'approve')).toBe(false)
  })
})

describe('push registration (thread L6)', () => {
  it('is read: any paired key registers its own device', () => {
    expect(methods.filter((m) => m.startsWith('remote.push.')).sort()).toEqual(['remote.push.activity', 'remote.push.register', 'remote.push.status', 'remote.push.unregister'])
    for (const m of methods.filter((m) => m.startsWith('remote.push.'))) expect(METHOD_CAPABILITY[m as keyof typeof METHOD_CAPABILITY]).toBe('read')
  })
})

describe('requiredCapability', () => {
  it('session.create needs approve only for an auto thread', () => {
    expect(requiredCapability({ method: 'session.create', params: { permission: 'auto' } } as never)).toBe('approve')
    expect(requiredCapability({ method: 'session.create', params: { permission: 'edits' } } as never)).toBe('operate')
    expect(requiredCapability({ method: 'session.create', params: {} } as never)).toBe('operate')
    expect(requiredCapability({ method: 'session.create', params: { master: true } } as never)).toBe('operate')
    expect(requiredCapability({ method: 'session.create', params: { master: true, permission: 'auto' } } as never)).toBe('approve')
    expect(requiredCapability({ method: 'session.create', params: { master: false } } as never)).toBe('operate')
  })
})

describe('master threads', () => {
  it('pinning or starting a master needs operate, never admin', () => {
    expect(METHOD_CAPABILITY['session.setMaster']).toBe('operate')
    expect(requiredCapability({ method: 'session.setMaster', params: { sessionId: 's', master: true } } as never)).toBe('operate')
    for (const m of ['batch.setRules', 'batch.stopStep', 'batch.adopt', 'batch.archive', 'session.batch'] as const) expect(METHOD_CAPABILITY[m]).toBe('operate')
  })
})

describe('allows', () => {
  it('read is implied, admin covers all, the rest are literal', () => {
    expect(allows([], 'read')).toBe(true)
    expect(allows([], 'operate')).toBe(false)
    expect(allows(['operate'], 'operate')).toBe(true)
    expect(allows(['operate'], 'approve')).toBe(false)
    expect(allows(['admin'], 'approve')).toBe(true)
    expect(allows(['admin'], 'operate')).toBe(true)
  })
  it('admin never implies give or device; the loopback holds give and never device', () => {
    expect(allows(['admin'], 'give')).toBe(false)
    expect(allows(['admin'], 'device')).toBe(false)
    expect(allows(['give'], 'give')).toBe(true)
    expect(principalCaps(LOCAL_PRINCIPAL)).toContain('give')
    expect(principalCaps(LOCAL_PRINCIPAL)).not.toContain('device')
  })
  it('normalizeCaps adds read, drops junk and sorts', () => {
    expect(normalizeCaps(['operate', 'bogus', 'operate'])).toEqual(['operate', 'read'])
    expect(normalizeCaps([])).toEqual(['read'])
  })
})

describe('the Mac bridge (contract-macbridge.ts)', () => {
  it('no key can ever decide or set the Mac\'s policy, and a thread\'s tools stay on the loopback', () => {
    for (const m of ['macBridge.decide', 'macBridge.code', 'macBridge.pending', 'macBridge.policy.get', 'macBridge.policy.set', 'macBridge.shared.set', 'mac.readFile', 'mac.listDir', 'mac.fetchFile', 'mac.run', 'mac.writeFile'] as const)
      expect(METHOD_CAPABILITY[m]).toBe('local')
    expect(METHOD_CAPABILITY['macBridge.thread.get']).toBe('read')
  })
  it('a far answer goes through the box with approve; the local decide stays local (D1a)', () => {
    expect(METHOD_CAPABILITY['macBridge.far.list']).toBe('approve')
    expect(METHOD_CAPABILITY['macBridge.far.decide']).toBe('approve')
    expect(METHOD_CAPABILITY['macBridge.asks.report']).toBe('operate')
    expect(METHOD_CAPABILITY['macBridge.decide']).toBe('local')
  })
  it('a key reads what the Mac runs and may stop a command, nothing more', () => {
    expect(METHOD_CAPABILITY['macBridge.activity']).toBe('read')
    expect(METHOD_CAPABILITY['macBridge.stop']).toBe('operate')
  })
})

describe('computer use (contract-computer.ts)', () => {
  it('a key sees the live sessions and may stop one; the bridge tools stay on the loopback', () => {
    expect(METHOD_CAPABILITY['computer.sessions']).toBe('read')
    expect(METHOD_CAPABILITY['computer.stop']).toBe('operate')
    for (const m of ['app.computer', 'app.computerCancel', 'app.computerTools'] as const) expect(METHOD_CAPABILITY[m]).toBe('local')
    expect(METHOD_CAPABILITY['computer.proofHold']).toBe('local')
    for (const m of ['computer.history.read', 'computer.history.step'] as const) expect(METHOD_CAPABILITY[m]).toBe('local')
    for (const m of ['computer.settings.get', 'computer.settings.set', 'computer.verdicts.forget', 'computer.permissions', 'computer.service.retry'] as const)
      expect(METHOD_CAPABILITY[m]).toBe('local')
  })
})

describe('the giver and given computers (pc-setup.md)', () => {
  const req = (method: string, params?: unknown) => ({ method, params }) as Parameters<typeof capabilityRefusal>[1]
  const ADMIN = ['admin', 'read'] as const
  const GIVER = ['admin', 'give', 'read'] as const
  const DEVICE = ['device', 'operate', 'approve', 'read'] as const

  // A window reaching a far computer through the box reads a step's picture over its lane with its own key: the giver's,
  // an own computer's (the giver's thread read on the Mac mini), as any key that may ask fs.media for the token.
  it('media.read asks what fs.media asks, so every key that gets a picture\'s token may read its bytes', () => {
    expect(requiredCapability(req('media.read', { token: 'a'.repeat(32), offset: 0, length: 1 }))).toBe(requiredCapability(req('fs.media', { path: '/w/a.jpg' })))
    for (const caps of [ADMIN, ['own', 'operate', 'approve', 'read'], DEVICE, ['read']] as const) expect(capabilityRefusal(caps as never, req('media.read'))).toBeNull()
  })

  it('a setup link\'s pairing is the giver\'s; a pending key reaches only its own setup', () => {
    expect(requiredCapability({ method: 'remote.pairings.create', params: { name: 'PC', audience: 'client', caps: ['pending'], setup: { verifier: 'v', bundle: 'b', name: 'PC' } } } as never)).toBe('give')
    expect(requiredCapability({ method: 'remote.pairings.create', params: { name: 'PC', audience: 'client', caps: ['read'] } } as never)).toBe('admin')
    expect(allows(['admin'], 'pending')).toBe(false)
    expect(capabilityRefusal(['pending', 'read'], req('devices.mail'))).toBeNull()
    expect(capabilityRefusal(['pending', 'read'], req('accounts.pull'))).toMatch(/waits for Allow/)
  })

  it('introducing, handing off and withdrawing an account is the giver\'s alone', () => {
    expect(withCap('give')).toEqual(['accounts.confirm', 'accounts.push', 'accounts.released', 'accounts.removed', 'devices.activate', 'devices.kind', 'devices.offers', 'devices.post', 'devices.rekey', 'devices.remove', 'devices.setupProof'])
    for (const m of withCap('give')) {
      expect(capabilityRefusal([...ADMIN], req(m))).toMatch(/needs give/)
      expect(capabilityRefusal([...GIVER], req(m))).toBeNull()
      expect(capabilityRefusal([...DEVICE], req(m))).toMatch(/needs give/)
    }
  })

  it('a pull is any admin link\'s, a pull that takes a grant over is the giver\'s', () => {
    expect(requiredCapability(req('accounts.pull', {}))).toBe('admin')
    expect(requiredCapability(req('accounts.pull', { takeOver: true }))).toBe('give')
    expect(capabilityRefusal([...ADMIN], req('accounts.pull', { takeOver: true }))).toMatch(/needs give/)
    expect(capabilityRefusal([...DEVICE], req('accounts.pull', { takeOver: true }))).toMatch(/needs give/)
    expect(capabilityRefusal([...DEVICE], req('accounts.pull', {}))).toBeNull()
  })

  it('a device key cannot mint keys or pairings, change policy, edit add-ons or read LifeOS tokens', () => {
    for (const m of ['remote.keys.create', 'remote.pairings.create', 'remote.keys.revoke', 'remote.settings.set', 'addons.set', 'addons.remove', 'skills.set', 'addons.grant.setFields', 'addons.grant.refresh', 'harness.file', 'memory.exchange', 'away.apply', 'session.export.begin', 'thread.start', 'work.lifeos.setToken', 'work.lifeos.jwt', 'work.lifeos.signOut', 'linear.setToken']) {
      expect(capabilityRefusal([...DEVICE], req(m)), m).not.toBeNull()
    }
    // the same refusals hold even for a device key that somehow also holds admin
    expect(capabilityRefusal(['device', 'admin', 'read'], req('remote.keys.create'))).not.toBeNull()
    expect(capabilityRefusal(['device', 'admin', 'approve', 'read'], req('work.lifeos.jwt'))).not.toBeNull()
  })

  it('a sign-in is offered by one of his own computers alone, and only the giver reads and ends offers', () => {
    // A given or managed computer's key is refused at the gate; the box's kind check is the second wall (devices/offers.ts).
    expect(capabilityRefusal([...DEVICE], req('devices.offer'))).not.toBeNull()
    expect(capabilityRefusal(['own', ...DEVICE], req('devices.offer'))).toBeNull()
    for (const m of ['devices.offers']) {
      expect(capabilityRefusal(['own', ...DEVICE], req(m)), m).not.toBeNull()
      expect(capabilityRefusal(['admin', 'approve', 'operate', 'read'], req(m)), m).not.toBeNull()
      expect(capabilityRefusal(['admin', 'give', 'approve', 'operate', 'read'], req(m)), m).toBeNull()
    }
    // His press on one rides devices.computer, which no key reaches.
    expect(capabilityRefusal(['admin', 'give', 'approve', 'operate', 'read'], req('devices.computer'))).not.toBeNull()
  })

  it('a device key keeps its peer link and the window\'s ordinary calls', () => {
    for (const m of DEVICE_METHODS) {
      if (!(m in METHOD_CAPABILITY)) continue
      expect(capabilityRefusal([...DEVICE], req(m)), m).toBeNull()
    }
    expect(capabilityRefusal([...DEVICE], req('session.send'))).toBeNull()
    expect(capabilityRefusal([...DEVICE], req('session.approve'))).toBeNull()
    expect(capabilityRefusal(['device', 'read'], req('session.send'))).toMatch(/needs operate/)
  })

  it('a peer link opens for an admin key or a device key, never a client key', () => {
    expect(opensPeerLink(['admin', 'read'])).toBe(true)
    expect(opensPeerLink(['device', 'read'])).toBe(true)
    expect(opensPeerLink(['operate', 'approve', 'read'])).toBe(false)
  })

  it('every device method is a real contract method or one this build adds', () => {
    for (const m of DEVICE_METHODS) expect(m in METHOD_CAPABILITY || m.startsWith('devices.'), m).toBe(true)
  })
})
