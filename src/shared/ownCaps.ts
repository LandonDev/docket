/**
 * `own`: one of his own computers (docs/agents/pc-setup.md "One of his own
 * computers"). Its key is a device key like any given computer's; the box
 * holds `own` for it while that computer's live binding is of kind `own`
 * (devices/binding.ts, shared/computerKind.ts), so the giver's
 * `devices.kind` turns it on or off at once and Remove ends it with the
 * binding. With it the key may call every admin row named in `OWN_ALLOWED`
 * and none in `OWN_DENIED`. An admin row in neither is refused, and
 * ownCaps.test.ts fails on it until a lane names it here.
 *
 * Denied, whatever cap the row needs:
 * - credentials: all of capabilities.ts `DEVICE_REFUSED`, and sign-ins on the box;
 * - keys, pairings, sessions and the listener (every `remote.*` admin row);
 * - the box's deploy and its own machine: its name, switches, caps, profiler,
 *   public origins and Windows VM (`mayAct` gives `own` nothing to manage on the box);
 * - the giver's claim; `give` rows are never `own`'s (it holds no `give`);
 * - the giver's hold on harness config (`harness.take`): pressed at the giver alone;
 * - the Work rows whose pillar asks for admin itself: the outbox's grants, a job's links, mail's waiting rule;
 * - model tests' writes (docs/agents/model-tests.md): a task names commands the host runs and a run spends his
 *   limits, so each is his press at his window or a full client key of his, never a computer's key
 *   (modelTests/rpc.ts `testsWriteRefusal` refuses it again). Its reads are `read` rows and stay open.
 */

export const OWN_DENIED: ReadonlySet<string> = new Set([
  // credentials (DEVICE_REFUSED, ownCaps.test.ts holds it inside)
  'work.lifeos.setToken',
  'work.lifeos.jwt',
  'work.lifeos.sectors',
  'work.lifeos.sectors.apply',
  'work.lifeos.pairStart',
  'work.lifeos.pairCancel',
  'work.lifeos.signOut',
  'work.lifeos.link',
  'linear.setToken',
  'addons.grant.setFields',
  'addons.grant.clear',
  'addons.grant.refresh',
  'accounts.refreshLocal',
  // sign-ins on the box: the giver's (a sign-in made on an `own` computer is offered to the giver, lane D4)
  'antigravity.signIn.start',
  'antigravity.signIn.code',
  'antigravity.signIn.cancel',
  'antigravity.signOut',
  'antigravity.account.set',
  'work.frameio.signIn',
  'work.frameio.finish',
  'work.frameio.signOut',
  // keys, pairings, sessions, the listener
  'remote.status',
  'remote.keys.list',
  'remote.keys.create',
  'remote.keys.revoke',
  'remote.keys.revokeWithMade',
  'remote.pairings.create',
  'remote.pairings.list',
  'remote.pairings.revoke',
  'remote.sessions.list',
  'remote.sessions.revoke',
  'remote.settings.set',
  // the box's deploy and its own machine
  'host.deploy',
  'host.log',
  // the drain before the box's restart: his two numbers and his Restart now
  'drain.settings.set',
  'host.drainNow',
  // Open on… and Copy to… the box: `mayAct` gives `own` nothing there (an `own` computer reaches another by its lane, lane N6)
  'ui.open',
  'copy.piece',
  'host.name.set',
  'keeper.set',
  'host.tools.install',
  'host.gh.login',
  'updates.idle.set',
  'host.update',
  'host.restart',
  'admission.set',
  'power.settings.set',
  'limits.settings.set',
  'attachment.settings.set',
  'harness.settings.set',
  'memory.settings.set',
  'userServers.set',
  'doctor.profile',
  'antigravity.path.set',
  'providers.update',
  'providers.install',
  'work.set',
  'work.browser.video',
  'work.meet.setOrigin',
  'work.meet.proof',
  'work.guests.setOrigin',
  'work.guests.who',
  // the people under a link: a key that may not read who they are (`who`) does not press on them
  'work.guests.removePerson',
  'work.guests.allowPerson',
  // the clients guests sign in through: a credential of the box, as its other sign-ins are
  'work.guests.signin.get',
  'work.guests.signin.set',
  'work.frameio.setPublicUrl',
  'work.office.filesSetRoots',
  'work.office.vmSync',
  'work.winvm.setup',
  'work.winvm.settings',
  'work.winvm.display.upgrade',
  'work.winvm.display.downgrade',
  'work.winvm.point.restore',
  'work.winvm.point.delete',
  // Work's own checks ask for admin here (the outbox's grants send in his name with no press; a job's links; mail's
  // waiting rule): his desktop's alone
  'work.outbox.grant',
  'work.outbox.ungrant',
  'work.outbox.takeOffer',
  'work.outbox.dismissOffer',
  'work.addons.list',
  'work.addons.grant',
  'work.addons.revoke',
  'work.addons.propose',
  'work.addons.set',
  'work.outbox.setRules',
  'work.outbox.setForWork',
  'work.projects.create',
  'work.projects.apply',
  'work.projects.edit',
  'work.projects.setSteps',
  'work.links.set',
  'work.mail.setWaiting',
  // the giver
  'devices.claimGiver',
  // a full key's swap for a device key (devices/rekey.ts): only that full key claims, only the new key proves; an own
  // computer's key is neither
  'devices.rekeyStep',
  // a copy's request to replace a computer is allowed or declined from the giver or the phone alone (lane A2)
  'identity.replace.allow',
  'identity.replace.decline',
  // harness config: the files held on the giver wait for his press there (lane C3)
  'harness.take',
  // model tests: tasks (commands the host runs), runs (his limits), his judgement and the reveal are his press alone
  'tests.tasks.set',
  'tests.tasks.remove',
  'tests.settings.set',
  'tests.run.start',
  'tests.run.stop',
  'tests.run.skip',
  'tests.run.remove',
  'tests.judge.set',
  'tests.reveal'
])

/** Every other admin row: what his own computer may call on the box, as his desktop does. */
export const OWN_ALLOWED: ReadonlySet<string> = new Set([
  'accounts.headroom', 'accounts.pull', 'addons.remove', 'bridge.forward', 'addons.set', 'appearance.set', 'workspaceLayout.get', 'workspaceLayout.set', 'askList.get', 'askList.set', 'appshots.set', 'away.apply', 'build.set',
  'catalog.exchange', 'catalog.link', 'checkouts.pick.set', 'code.chunk', 'code.latest', 'crossHost.child', 'crossHost.landing',
  'crossHost.settled', 'crossHost.status', 'defaults.set', 'devices.ack', 'fleet.report', 'fleet.update.cancel', 'fleet.update.run', 'devices.challenge', 'devices.giver',
  'devices.list', 'devices.mail', 'devices.offer', 'devices.run', 'devices.ticket', 'harness.commit', 'harness.file', 'harness.manifest', 'harness.pull',
  'harness.pull.file', 'harness.status', 'harness.sync', 'harness.warm',
  'host.deployStatus', 'host.readiness', 'hosts.set', 'identity.replace.request', 'identity.replace.state', 'memory.exchange', 'memory.files', 'memory.status', 'memory.sync',
  'page.read', 'peer.chunk', 'peer.presence', 'peer.progress', 'peer.pull', 'peer.register', 'peer.reply', 'peer.servers',
  'plans.set', 'playbook.addLine', 'playbook.set', 'playbook.suggestions.list', 'playbook.suggestions.accept', 'playbook.suggestions.dismiss',
  'ports.bound', 'ports.close', 'ports.data', 'ports.offer', 'ports.open', 'project.setAccounts',
  'project.setPreamble', 'project.setStartOn', 'project.settings.set', 'relay.browserEndpoints', 'relay.closed',
  'relay.frames', 'relay.notice', 'release.announce', 'review.set', 'reviewRecipes.set', 'rules.set', 'session.export.abort', 'session.export.begin',
  'session.export.branch.begin', 'session.export.branch.chunk', 'session.export.commit', 'session.export.part',
  'session.import.abort', 'session.import.begin', 'session.import.branch.chunk', 'session.import.branch.commit',
  'session.import.commit', 'session.import.part', 'session.import.release', 'session.move', 'session.move.preview',
  'session.move.status', 'skills.remove', 'skills.set', 'sync.now', 'sync.policy.set', 'thread.adopt', 'thread.answer', 'thread.archive',
  'thread.askRule', 'thread.check', 'thread.claim', 'thread.events', 'thread.fleet', 'thread.forward', 'thread.interrupt', 'thread.join', 'thread.list',
  'thread.pause', 'thread.read', 'thread.resume', 'thread.rules', 'thread.send', 'thread.spawn', 'thread.start', 'thread.trial',
  'thread.wait', 'turnpass.set', 'wip.put', 'work.digest.set',
  'work.office.filesCopyOut', 'work.office.filesCopySet',
 
  'work.routines.playRemove', 'work.routines.playSave', 'work.routines.remove', 'work.routines.save',
  'work.home.claim', 'work.standIn.ensure', 'work.home.release', 'work.workspace.set', 'workspace.setAccounts', 'workspace.setDesignSystem', 'workspace.setPreamble'
])
