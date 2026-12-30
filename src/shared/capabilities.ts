import type { ClientRequest } from './contract'
import { CROSS_HOST_PRESS, JOB_ADOPT_FEATURE, JOB_CODE_MOVE_FEATURE, PROJECT_THREAD_FEATURE, PROJECT_MOVE_FEATURE } from './moveFeature'
import { MODEL_TESTS_CAPS } from './contract-modelTests'
import { WORK_CAPS } from './contract-work'
import { DEVICES_CAPS } from './contract-devices'
import { SERVERS_CAPS } from './contract-servers'
import { OWN_ALLOWED, OWN_DENIED } from './ownCaps'

/**
 * What a remote caller may do. `read` is implied for every key; `admin`
 * implies read, operate and approve and every admin row. Two caps it never
 * implies (docs/agents/pc-setup.md):
 * - `give`: credential control over other computers (introducing or
 *   withdrawing an account, a handoff, a takeover). One key holds it, the
 *   giver's (the Mac whose Accounts page signs in), claimed once
 *   (`devices.claimGiver`) or moved on the box itself (`devices.setGiver`).
 * - `device`: a given computer's key. Its admin-tier calls are the
 *   allowlist `DEVICE_METHODS` (its peer link, the sync followers' reads,
 *   its own letters), never more, and `DEVICE_REFUSED` is refused whatever
 *   else the key holds.
 * - `own`: one of his own computers' device key (shared/ownCaps.ts). Never
 *   stored on a key row: the box adds it while the key's live binding is of
 *   kind `own` (devices/binding.ts `withKind`). Its admin-tier calls are
 *   `OWN_ALLOWED`, and `OWN_DENIED` is refused whatever cap the row needs.
 * - `pending`: a key a setup link's claim minted (devices/setupPairings.ts),
 *   before the giver's Allow. It reaches `/api/setup/*` alone over HTTP, and
 *   on a socket only `devices.mail` and `devices.challenge`; it ends with the
 *   link unless `devices.activate` makes it a device key.
 * A method marked `local` never runs for a remote connection at all: the
 * loopback socket the desktop renderer uses is the only caller that gets it
 * (src/main/server/index.ts `LOCAL_PRINCIPAL`).
 */
export type Capability = 'read' | 'operate' | 'approve' | 'admin' | 'give' | 'device' | 'pending' | 'own'
export const CAPABILITIES: readonly Capability[] = ['read', 'operate', 'approve', 'admin', 'give', 'device', 'pending', 'own']
/** What the loopback socket holds: everything but `device`, `pending` and `own`, which only narrow or widen a key. */
export const LOCAL_CAPS: readonly Capability[] = ['read', 'operate', 'approve', 'admin', 'give']
export type MethodCapability = Capability | 'local'

/** Bumped by hand when a client must know the contract moved under it. */
export const CONTRACT_VERSION = 1

/** What this host's server takes beyond the contract number, listed in its hello: a client asks for one only of a host
 *  that names it. `create.steps`: `session.create` runs a draft's first-send steps itself (`items`, `mailAdopt`,
 *  `bridge`, the first message's `attachments`), which an older host would drop unread. `create.draft`: it also runs an
 *  ordinary draft's first send whole, the draft's speed (`tune`) and its message (`send`) as their own requests, last
 *  (createSteps.ts). `create.worktree`: it makes a new thread's own worktree in the create (`worktree`), with no row
 *  under the repo; an older one would drop the pick unread and run in the repo's folder. `defaults.list`: every
 *  scope's thread defaults in one ask. The `rulesSync.*` features let a follower
 *  move its global Plans or Reviews settings to the box. `ask`: a message
 *  marked as a question (`ask` on `session.send` and `queue.add`) is wrapped
 *  as one (kept for a client that still sets the mark; the desktop's own switch is gone).
 *  `rules.standing`: the host keeps a master's standing rules (`ThreadRules.standing`,
 *  `session.create`'s `masterRules`); an older one would take the save and keep nothing. `masters`: `batch.masters`,
 *  every unarchived master in one answer (the Mac's menu bar item).
 *  `forward`: it takes `session.forward` (Send to thread…, Report to Docket). `alsoSend`: it takes
 *  `session.alsoSend` (Also send to's copy, judged a master on the host). `forwardFiles`: it takes
 *  `session.forwardFiles` (the picker asks which files would stay behind). `queue.order`: `queue.add`'s `order`
 *  mark, a board order never taken as a question card's answer (sessions.ts `queueAdd`): an older host drops the mark
 *  unread and could take the words as one, so the phone and the desktop send an order only to a host that names it
 *  (batchWords.ts `takesOrders`). Through the box's relay the carrier composes the hello with what the far host
 *  published with its presence (MacPresence.features, relay.ts `attachRelayed`). `threads.startOnce`: it takes a
 *  batch's start idempotently under its caller's id, so a start whose answer was lost may be sent again
 *  (contract-crosshost.ts `START_ONCE`). Round 14's `cleanup.guarded` is withdrawn with the archive checkbox it
 *  gated (I R15): a batch archive never deletes anything on any host, so there is nothing to advertise.
 *  `threads.reach`: it asks the one reach rule at every far read and applies a source's fence to what it is told
 *  automatically (contract-crosshost.ts `CROSS_HOST_REACH`). `threads.forward`: it carries (the box) or takes (a target) a
 *  call one of his computers makes to another through the box (shared/forwarding.ts `FORWARD_FEATURE`).
 *  `threads.startAgain`: it starts a thread from another's work kept on the box (contract-crosshost.ts `START_AGAIN`).
 *  `bridge.forward`: it carries (the box) or sends (an asker) a Mac bridge call between his computers (lane N3,
 *  `BRIDGE_FORWARD_FEATURE`).
 *  `copy.there`: it takes `ui.open` and `copy.piece`, Open on… and Copy to… (lane N6, shared/copyThere.ts).
 *  `resume.push`: a dial that names the shown thread gets its page pushed after hello (shared/resumeAsk.ts).
 *  `away.history`: read saved Away notices and opt in to quiet reports.
 *  `reviewPins`: save individual results and watch for changes.
 *  `reviews`: it keeps reviews the host runs (`reviews.list`, `reviews.get`, the `reviews-changed` push; docs/agents/reviews.md).
 *  `reviews.view`: it answers `reviews.view`, a thread's review with its rounds for its panel, and lists reviews read from the
 *  rounds it records beside the ones it keeps.
 *  `askList`: it keeps the list of what he asked for and merges another computer's (contract-askList.ts).
 *  `reviews.history`: it answers `reviews.history`, a workspace's reviews with their rounds and builds for One Docket's Reviews page.
 *  `eta.jobs`: thread forecasts include stages and time between turns.
 *  `eta.summaries`: a single read of expected times for visible activity rows.
 *  `effort.persistent`: it knows the `persistent` effort (catalog.ts MODE_RUNGS); a host without it refuses a frame
 *  that names the word, so one of his computers names it to another only where that one says this (PERSISTENT_FEATURE).
 *  `resources.made`: it answers `resources.made.list`, the Resources tab's read (contract-resources-made.ts).
 *  `resources.shown`: a master's own pages are in its Resources as they are shown, so its page offers no Keep.
 *  `watch.own`: the giver judges an `own` computer's window itself (`viewerEnv`, giverDevices.ts `watchOpen`), so the box
 *  asks it for that cell of the watch rule; a giver without it is never asked (video/published.ts `turnedOn`).
 *  `list.ids`: `session.list` takes `ids`, so naming an archived thread lists no archive (store.ts `want`). */
export const HOST_FEATURES = ['create.steps', 'create.draft', 'create.worktree', 'defaults.list', 'rulesSync.plans', 'rulesSync.review', 'rulesSync.hosts', 'rulesSync.recipes', 'rulesSync.playbook', 'playbook.suggestions', 'remote.ticket', 'answer.parts', 'ask', 'rules.standing', 'rules.askPlan', 'masters', 'forward', 'alsoSend', 'forwardFiles', 'queue.order', 'threads.startOnce', 'threads.reach', 'threads.trial', CROSS_HOST_PRESS, 'threads.forward', 'threads.startAgain', 'bridge.forward', 'threads.move', PROJECT_THREAD_FEATURE, PROJECT_MOVE_FEATURE, JOB_ADOPT_FEATURE, JOB_CODE_MOVE_FEATURE, 'copy.there', 'resume.push', 'relay.rawFrames', 'effort.persistent', 'eta.summaries', 'eta.jobs', 'reviewPins', 'reviews', 'reviews.view', 'reviews.history', 'away.history', 'watch.own', 'limits.fableReturn', 'resources.made', 'resources.shown', 'askList', 'list.ids'] as const
export { SECTOR_DIRECTORY_FEATURE } from './sectorFeature'
export type HostFeature = (typeof HOST_FEATURES)[number]
/** The host knows the `persistent` effort. */
export const PERSISTENT_FEATURE: HostFeature = 'effort.persistent'
/** The giver judges an `own` computer's window by his switch there (docs/agents/live-video.md "Who may watch"). */
export const WATCH_OWN_FEATURE: HostFeature = 'watch.own'
/** The host answers `limits.settings` with the switch back to Fable (`fableReturn`): Settings draws its loading rows to match. */
export const FABLE_RETURN_FEATURE: HostFeature = 'limits.fableReturn'

/** Every contract method and the capability it needs. A new method without
 *  a row fails typecheck, so nothing reaches a remote caller ungated. */
export const METHOD_CAPABILITY: Record<ClientRequest['method'], MethodCapability> = {
  // local-only: the codex bridge's caller-claimed sessionId and host-process
  // plumbing never come over the tunnel.
  'app.listThreads': 'local',
  'app.readThread': 'local',
  'app.linksPropose': 'local',
  'app.linkedWorkspaces': 'local',
  'app.startThread': 'local',
  'app.planComplete': 'local',
  'app.htmlPreview': 'local',
  'app.htmlRender': 'local',
  'app.pageGuide': 'local',
  'app.browserTools': 'local',
  'app.browser': 'local',
  'app.citeSource': 'local',
  'app.spawnAgent': 'local',
  'app.sendToAgent': 'local',
  'app.checkAgent': 'local',
  'app.waitForAgent': 'local',
  'app.answerAgent': 'local',
  'app.interruptAgent': 'local',
  'app.listAgents': 'local',
  'app.listHosts': 'local',
  'app.listLimits': 'local',
  'app.updateNotes': 'local',
  'app.postStatus': 'local',
  'app.noteDecision': 'local',
  'app.noteAsks': 'local',
  'app.askUser': 'local',
  'app.askCancel': 'local',
  'app.planThreads': 'local',
  'app.mergeBranch': 'local',
  'app.reportFindings': 'local',
  'app.reviewRequest': 'local',
  'app.reportReview': 'local',
  'app.reviewRead': 'local',
  'app.batchGate': 'local',
  'app.deployWatch': 'local',
  'app.batchRules': 'local',
  'app.adoptThread': 'local',
  'app.archiveThreads': 'local',
  'app.restartElsewhere': 'local',
  'app.moveThread': 'local',
  'app.needsYou': 'local',
  'app.playbook': 'local',
  'app.pinLook': 'local',
  'app.buildLook': 'local',
  'app.addonList': 'local',
  'app.addonAdd': 'local',
  'app.addonRemove': 'local',
  'app.addonFind': 'local',
  'app.addonCall': 'local',
  'app.addonSignIn': 'local',
  'app.addonKey': 'local',
  'app.addonEdit': 'local',
  'app.addonRecipe': 'local',
  'app.computer': 'local',
  'app.computerCancel': 'local',
  'app.computerTools': 'local',
  'app.skillList': 'local',
  'app.skillWrite': 'local',
  'app.skillRemove': 'local',
  'stall.report': 'local',
  'dap.connect': 'local',
  'lsp.ensure': 'local',
  'lsp.status': 'local',
  'idea.eula': 'local',
  'idea.acceptEula': 'local',
  'idea.checkUpdate': 'local',
  'providers.update': 'admin',
  'providers.install': 'admin',
  'fim.complete': 'local',

  // read
  'catalog.get': 'read',
  'doctor.get': 'read',
  'doctor.profile': 'admin',
  'workspace.list': 'read',
  'workspace.root': 'read',
  'workspace.icon': 'read',
  'workspace.getSnapshot': 'read',
  'project.list': 'read',
  'project.changes': 'read',
  'project.diff': 'read',
  'project.files': 'read',
  'project.log': 'read',
  'project.branches': 'read',
  'project.show': 'read',
  'project.compare': 'read',
  'project.blame': 'read',
  'file.read': 'read',
  'fs.list': 'read',
  'fs.read': 'read',
  'fs.watch': 'read',
  'fs.inspectPaths': 'read',
  'fs.listPath': 'read',
  'fs.media': 'read',
  'fs.page': 'read',
  'fs.pagePart': 'read',
  'fs.projectFiles': 'read',
  'fs.readBase64': 'read',
  'fs.readPreview': 'read',
  'fs.readText': 'read',
  'fs.readPart': 'read',
  'fs.tree': 'read',
  'fs.statFiles': 'read',
  'fs.digest': 'read',
  'git.branches': 'read',
  'git.compare': 'read',
  'git.diffIndex': 'read',
  'git.diffStats': 'read',
  'git.fileDiff': 'read',
  'git.fileMedia': 'read',
  'git.log': 'read',
  'git.rangeContext': 'read',
  'git.stagedContext': 'read',
  'github.details': 'read',
  'github.prDiff': 'read',
  'github.prStatus': 'read',
  'github.thread': 'read',
  'github.inbox': 'read',
  'checkpoint.status': 'read',
  'linear.status': 'read',
  'linear.teams': 'read',
  'linear.issues': 'read',
  'linear.details': 'read',
  'linear.thread': 'read',
  'build.get': 'read',
  'build.effective': 'read',
  'build.targets': 'read',
  'build.remote': 'read',
  'build.detect': 'read',
  'build.status': 'read',
  'rules.get': 'read',
  'playbook.get': 'read',
  'playbook.facts': 'read',
  'plans.get': 'read',
  'defaults.get': 'read',
  'defaults.list': 'read',
  'turnpass.get': 'read',
  'review.get': 'read',
  'hosts.get': 'read',
  'reviewRecipes.get': 'read',
  'appshots.get': 'read',
  'commands.list': 'read',
  'attachment.read': 'read',
  'accounts.list': 'read',
  'notes.get': 'read',
  'notes.list': 'read',
  'notes.search': 'read',
  'search.project': 'read',
  'session.search': 'read',
  // Cancel one of the socket's own bulk reads (lane.ts): reach no wider than the read it names.
  'request.cancel': 'read',
  'session.list': 'read',
  'session.changes': 'read',
  'session.events': 'read',
  'session.rowBody': 'read',
  'session.subscribe': 'read',
  'session.unsubscribe': 'read',
  'session.context': 'read',
  'session.taskLog': 'read',
  'queue.list': 'read',

  // operate
  'workspace.create': 'operate',
  'workspace.delete': 'operate',
  'workspace.rename': 'operate',
  'workspace.setSnapshot': 'operate',
  'project.create': 'operate',
  'project.rename': 'operate',
  'project.setBranch': 'operate',
  'project.archive': 'operate',
  'project.delete': 'operate',
  'project.commit': 'operate',
  'project.push': 'operate',
  'project.mergeFrom': 'operate',
  'project.mergeInto': 'operate',
  'fs.write': 'operate',
  'fs.create': 'operate',
  'fs.rename': 'operate',
  'fs.delete': 'operate',
  'fs.copyPath': 'operate',
  'fs.createPath': 'operate',
  'fs.deletePath': 'operate',
  'fs.movePath': 'operate',
  'fs.renamePath': 'operate',
  'fs.writeText': 'operate',
  'git.checkout': 'operate',
  'git.clone': 'operate',
  'git.commitStaged': 'operate',
  'git.createBranch': 'operate',
  'git.discardFile': 'operate',
  'git.pull': 'operate',
  'git.push': 'operate',
  'git.stageAll': 'operate',
  'git.stageContents': 'operate',
  'git.stageFile': 'operate',
  'git.stash': 'operate',
  'git.sync': 'operate',
  'git.unstageAll': 'operate',
  'git.unstageFile': 'operate',
  'github.comment': 'operate',
  'github.createPr': 'operate',
  'github.inboxRefresh': 'operate',
  'checkpoint.keep': 'operate',
  'checkpoint.undo': 'operate',
  'linear.comment': 'operate',
  'build.pull': 'operate',
  'build.run': 'operate',
  'build.cancel': 'operate',
  'attachment.save': 'operate',
  'accounts.refresh': 'operate',
  // Account sync between hosts (thread V): only an admin key moves a credential, local only decides where sign-ins go.
  'accounts.sync': 'local',
  'accounts.setHome': 'local',
  'accounts.delete': 'local',
  'notes.upsert': 'operate',
  'notes.delete': 'operate',
  'projectLogo.save': 'operate',
  'projectLogo.remove': 'operate',
  'text.generate': 'operate',
  'session.create': 'operate', // permission: 'auto' needs approve (requiredCapability)
  'session.send': 'operate',
  'session.forward': 'operate',
  'session.alsoSend': 'operate',
  'session.forwardFiles': 'operate',
  'session.interrupt': 'operate',
  'session.preconnect': 'operate',
  'session.focus': 'operate',
  'harness.warm': 'admin',
  'session.pause': 'operate',
  'session.resume': 'operate',
  'session.start': 'operate',
  'session.markStatus': 'local',
  'session.proofShellCall': 'local',
  'session.continueAllErrors': 'operate',
  'session.pauseAllRunning': 'operate',
  'session.resumeAllPaused': 'operate',
  'session.batch': 'operate',
  'session.rename': 'operate',
  'session.notes.get': 'read',
  'session.notes.set': 'operate',
  'session.setThreadRules': 'operate',
  'session.archive': 'operate',
  // Thread resources (contract-resources.ts): ids only, never a caller path; removal runs on the owning host.
  'resources.list': 'read',
  'resources.listAll': 'read',
  // What threads made for him (contract-resources-made.ts): a read of what the host already holds.
  'resources.made.list': 'read',
  'resources.made.change': 'approve',
  'resources.board.open': 'approve', 'resources.board.edit': 'approve', 'resources.board.undo': 'approve', 'resources.board.make': 'approve', 'resources.board.versions': 'approve', 'resources.board.restore': 'approve',
  'resources.pictures.get': 'read',
  'resources.pictures.edit': 'approve',
  'resources.pictures.new': 'approve',
  'app.resource': 'local',
  'resources.remove': 'operate',
  // Admission control (contract-admission.ts): read the cap and its sizing; only an admin pins it.
  'admission.get': 'read',
  'admission.set': 'admin',
  // An update's drain (contract-drain.ts): anyone may look; his two numbers and his Restart now are an admin's.
  'drain.settings': 'read',
  'drain.settings.set': 'admin',
  'host.drainNow': 'admin',
  // The keeper (contract-keeper.ts): anyone may look; it writes a login agent on that computer, so only an admin turns it.
  'keeper.get': 'read',
  'keeper.set': 'admin',
  // Update without a click (contract-hostUpdate.ts): anyone may look; installing or restarting Docket there is an admin's.
  'updates.idle.get': 'read',
  'updates.idle.set': 'admin',
  'host.update': 'admin',
  'host.restart': 'admin',
  // Ready for work (contract-readiness.ts): his keys read it (FileVault, signing, sign-ins); a given computer's does not.
  'host.readiness': 'admin',
  // Tools and the GitHub sign-in (contract-tools.ts): they install and sign in on that computer, so admin; from afar the manage table.
  'host.tools.install': 'admin',
  'host.gh.login': 'admin',
  // Away from computer (contract-away.ts): anyone may look; the switch answers every thread's approvals (allowed, a money act denied), so it needs approve; the peer leg is admin.
  'away.history': 'read',
  'away.get': 'read',
  'away.set': 'approve',
  'away.apply': 'admin',
  // Themes and the composer's models (contract-appearance.ts): anyone may look; a write reaches every computer, so admin.
  'appearance.get': 'read',
  'appearance.set': 'admin',
  'workspaceLayout.get': 'admin',
  'workspaceLayout.set': 'admin',
  // What he asked for (contract-askList.ts): his words, so his computers alone read and merge them. A press is his
  // own window's on the computer he sits at: no key makes one, his phone's included, until the phone's plan.
  'askList.get': 'admin',
  'askList.set': 'admin',
  'askList.press': 'local',
  // Antigravity's Google sign-in (contract-antigravity.ts): anyone may look; a sign-in or sign-out changes the host's accounts, so admin.
  'antigravity.accounts': 'read',
  'antigravity.signIn.start': 'admin',
  'antigravity.signIn.code': 'admin',
  'antigravity.signIn.cancel': 'admin',
  'antigravity.signOut': 'admin',
  // His name and colour for an account, and the path agy is looked for at: the path runs as the person, so admin.
  'antigravity.account.set': 'admin',
  'antigravity.path': 'read',
  'antigravity.path.set': 'admin',
  // Open on… and Copy to… (lane N6): from afar a manage row (shared/manage.ts); a key's own row is admin. A copy's read
  // and his press on a held copy are this computer's own window's.
  'ui.open': 'admin',
  'copy.piece': 'admin',
  'copy.read': 'local',
  'copy.held': 'local',
  'copy.decide': 'local',
  // The add-on registry and the skills store (contract-addons.ts, contract-skills.ts): anyone may
  // look; a write is admin, since a stdio add-on runs as the person on every host. The peer
  // leg is these same methods over the Mac's admin link.
  'addons.list': 'read',
  'addons.tools': 'read',
  'addons.set': 'admin',
  'addons.remove': 'admin',
  // Add-on grants (contract-addonGrants.ts): the view is read; values and refreshes are admin; a sign-in opens a browser on this machine, so never for a remote key.
  'addons.grant.list': 'read',
  'addons.grant.setFields': 'admin',
  'addons.grant.clear': 'admin',
  'addons.grant.refresh': 'admin',
  'addons.grant.signIn': 'local',
  'addons.grant.cancel': 'local',
  'skills.list': 'read',
  'skills.get': 'read',
  'skills.set': 'admin',
  'skills.remove': 'admin',
  'session.delete': 'operate',
  'session.restart': 'operate',
  'session.continue': 'operate',
  'session.reroute': 'operate',
  'session.answer': 'operate',
  'session.tune': 'operate',
  'session.retype': 'operate',
  // The project plan (contract-projectplan.ts): read the state, operate the rest.
  'projectPlan.get': 'read',
  'projectPlan.pin': 'operate',
  'projectPlan.tick': 'operate',
  'projectPlan.link': 'operate',
  'projectPlan.linkOf': 'read',
  'session.setGoal': 'operate',
  'session.clearGoal': 'operate',
  'session.compact': 'operate',
  'session.killBackground': 'operate',
  'session.stopTask': 'operate',
  'session.pin': 'operate',
  'queue.add': 'operate',
  'queue.remove': 'operate',
  'queue.update': 'operate',
  'queue.reorder': 'operate',
  'queue.compactNext': 'operate',
  'queue.steer': 'operate',

  // approve: anything that lets a thread act without a prompt
  'session.approve': 'approve',
  'session.permission': 'approve',

  // admin
  'rules.set': 'admin',
  'playbook.set': 'admin',
  'playbook.addLine': 'admin',
  // A preview can quote his own messages. It stays on the same personal channel as a decision.
  'playbook.suggestions.list': 'admin',
  'playbook.suggestions.accept': 'admin',
  'playbook.suggestions.dismiss': 'admin',
  'defaults.set': 'admin',
  // the peer leg of the hosts' catalogs (server/peerCatalogs.ts)
  'catalog.exchange': 'admin',
  'plans.set': 'admin',
  'plan.implement': 'operate',
  'turnpass.set': 'admin',
  'review.set': 'admin',
  'hosts.set': 'admin',
  // his alone past the table: only a press of his saves a recipe (server/reviews/recipes.ts `recipePressRefusal`)
  'reviewRecipes.set': 'admin',
  'review.override': 'approve',
  'build.set': 'admin',
  'appshots.set': 'admin',
  'project.setAccounts': 'admin',
  'project.setStartOn': 'admin',
  'workspace.setAccounts': 'admin',
  'project.setPreamble': 'admin',
  'workspace.setPreamble': 'admin',
  // A workspace's design system (designSystem.ts): his setting is a settings write; the fill reads the repo and writes nothing.
  'workspace.setDesignSystem': 'admin',
  'workspace.detectDesignSystem': 'read',
  // One project across hosts (shared/projectLinks.ts): the linker stamps
  // a peer's rows, a far start finds or makes this host's copy, and a
  // linked project's settings are read from and written to its home.
  'catalog.link': 'admin',
  'project.ensureLinked': 'operate',
  'project.cloneAll': 'operate',
  'project.settings.get': 'read',
  'project.settings.set': 'admin',
  // Pinning a master is steering threads: the key that starts and sends may make one a master.
  'session.setMaster': 'operate',
  'session.successorPlan': 'read',
  'reviewPins.list': 'read',
  'reviews.list': 'read',
  'reviews.get': 'read',
  'reviews.view': 'read',
  'reviews.history': 'read',
  // his press past this row (reviews/recipes.ts `recipePressRefusal`)
  'reviews.skip': 'approve',
  'reviewPins.set': 'operate',
  // The person's read marks: a read key watches without moving them.
  'session.markRead': 'operate',
  'session.markUnread': 'operate',
  // He opened a server beside a thread: its row and tab alone; what is done there asks its own right.
  'session.server': 'operate',
  // Clearing a Needs you hides what asks for him: the key that may answer an approval, and only as his press (server/needClear.ts).
  'session.clearNeed': 'approve',
  // A master's run plan (contract-runplan.ts): reads, and his presses, which also pass only his press (server/hisPress.ts).
  'runPlan.get': 'read',
  'runPlan.brief': 'read',
  'runPlan.start': 'approve',
  'runPlan.release': 'approve',
  'runPlan.hold': 'approve',
  'runPlan.sendGo': 'approve',
  // A master thread's batch (contract-batch.ts): reads, the rules a person may set, the batch's membership and its end.
  'batch.get': 'read',
  'batch.board': 'read',
  'batch.done': 'read',
  'batch.timeline': 'read',
  'batch.log': 'read',
  // Expected times (contract-eta.ts): reads.
  'eta.get': 'read',
  'eta.summaries': 'read',
  'eta.board': 'read',
  'eta.usual': 'read',
  'eta.report': 'read',
  'batch.children': 'read',
  'batch.masters': 'read',
  'batch.setRules': 'operate',
  'batch.stopStep': 'operate',
  'batch.clearNeed': 'operate',
  // A master's sister (contract-sister.ts): reading her answers is a read; a question spends his accounts, as a send does.
  'sister.get': 'read',
  'sister.open': 'operate',
  'sister.model': 'operate',
  'sister.stop': 'operate',
  'sister.startOver': 'operate',
  'sister.restore': 'operate',
  'sister.seen': 'operate',
  // Compacting her spends his accounts, as a thread's compact does; her breakdown is a read.
  'sister.compact': 'operate',
  'sister.context': 'read',
  'batch.seen': 'operate',
  'batch.summarize': 'operate',
  'batch.adopt': 'operate',
  'batch.archive': 'operate',
  // A prototype thread's looks (looks.ts): the reads, his pick, which starts a thread, and his notes, which reach it.
  'looks.get': 'read',
  'looks.list': 'read',
  'looks.build': 'operate',
  'looks.note': 'operate',
  'looks.note.remove': 'operate',
  'looks.notes.send': 'operate',
  'linear.setToken': 'admin',
  // A paired phone registers its own push token (thread L6): the key's own row, read suffices.
  'remote.push.register': 'read',
  'remote.push.unregister': 'read',
  'remote.push.status': 'read',
  'remote.push.activity': 'read',
  'remote.status': 'admin',
  // A computer's one name (hostLabel.ts): any caller reads it; setting it is the owner's. Lane B1 opens the set to `own`.
  'host.name.get': 'read',
  'host.name.set': 'admin',
  'remote.keys.list': 'admin',
  'remote.keys.create': 'admin',
  'remote.keys.revoke': 'admin',
  'remote.keys.revokeWithMade': 'admin',
  'remote.pairings.create': 'admin',
  'remote.pairings.list': 'admin',
  'remote.pairings.revoke': 'admin',
  'remote.sessions.list': 'admin',
  'remote.sessions.revoke': 'admin',
  'remote.settings.set': 'admin',
  // A page a thread showed: no more than the /asset mirror serves to any client key.
  'page.read': 'read',
  // A slice of a media file by the token `fs.media` minted for it: no more than that `read` answer's address loads
  // (the /asset mirror serves it to any client key), so a window reaching a far computer through the box reads a
  // picture's bytes over its own lane with the key that asked (lib/farMedia.ts), an own computer's too.
  'media.read': 'read',
  // Introducing, handing off and withdrawing an account is the giver's alone (pc-setup.md); a pull is any admin
  // link's or a device's, a pull that takes a grant over is the giver's (requiredCapability).
  'accounts.push': 'give',
  'accounts.pull': 'admin',
  'accounts.confirm': 'give',
  'accounts.released': 'give',
  'accounts.removed': 'give',
  'accounts.headroom': 'admin',
  'accounts.refreshLocal': 'admin',
  // Harness config sync (remote/harnessSync.ts): a computer sends its config to the box and pulls what another wrote; the pane's status, Sync now and Take.
  'harness.manifest': 'admin',
  'harness.file': 'admin',
  'harness.commit': 'admin',
  'harness.pull': 'admin',
  'harness.pull.file': 'admin',
  'harness.take': 'admin',
  'harness.status': 'admin',
  'harness.sync': 'admin',
  'harness.settings.set': 'admin',
  // Memory sync (remote/memorySync.ts): the harnesses' notes cross both ways between hosts; the pane's status and Sync now.
  'memory.exchange': 'admin',
  'memory.files': 'admin',
  'memory.status': 'admin',
  'memory.sync': 'admin',
  'memory.settings.set': 'admin',
  // Attachments on a remote thread (contract-attachments.ts): upload into the thread's dir; read a file here in ranges for an uploader.
  'attachment.begin': 'operate',
  'attachment.chunk': 'operate',
  'attachment.commit': 'operate',
  'attachment.abort': 'operate',
  'attachment.digest': 'read',
  'attachment.readRange': 'read',
  'attachment.settings': 'read',
  'attachment.settings.set': 'admin',
  // Keep awake (contract-power.ts): This Mac's row on Settings → Hosts.
  'power.status': 'read',
  'power.settings.set': 'admin',
  // Threads resume by themselves (contract-limits.ts): a computer's two switches on Settings → Threads.
  'limits.settings': 'read',
  'limits.settings.set': 'admin',
  // His own MCP servers (userServers.ts): which workspaces' threads start each, on Settings → Threads.
  'userServers.get': 'read',
  'userServers.set': 'admin',
  // A computer's CPU and memory and Docket's part of it (hostLoad.ts): Overview and a computer's Load section read it while they show.
  'load.get': 'read',
  // What is running on a computer, thing by thing (running.ts): each thread's things with their cost, from the look load.get takes.
  'running.get': 'read',
  // His Stop on one thing by its id (running/stop.ts): the same right as running a command there.
  'running.stop': 'operate',
  // Every computer this host knows with its presence and facts (remote/hostsTable.ts).
  'hosts.facts': 'read',
  'hosts.unwatch': 'read',
  'sync.status': 'read',
  'sync.now': 'admin',
  // Checkouts as a synced kind (checkouts.ts): the box's list and his pick of projects per computer, and Pull there.
  'checkouts.list': 'read',
  'checkouts.pick.set': 'admin',
  'checkouts.pull': 'operate',
  // Sync options (shared/syncPolicy.ts, remote/syncPolicy.ts): kept on the box; a set is also a row of mayAct.
  'sync.policy.get': 'read',
  'sync.policy.set': 'admin',
  // Update all (shared/fleetWant.ts, fleet/wants.ts): wants kept on the box; a press is also a row of mayAct, a report a
  // computer's own link alone.
  'fleet.wants': 'read',
  'fleet.update.run': 'admin',
  'fleet.update.cancel': 'admin',
  'fleet.report': 'admin',
  // Code-only updates (contract-code.ts): the pack script's word and This Mac's switch stay on the loopback socket; a Mac asks a host for the pack as admin.
  'code.announce': 'local',
  'code.latest': 'admin',
  'code.chunk': 'admin',
  'code.settings.get': 'local',
  'code.settings.set': 'local',
  // A computer's own publish, told to the box, which tells every host (releaseAnnounce.ts).
  'release.announce': 'admin',
  // Moving a thread between hosts (contract-session-move.ts, shared/moving.ts): asked of a host by its window, the phone or
  // a computer, judged by mayAct's move row for both ends; peers answer as admin.
  'session.move': 'admin',
  'session.import.begin': 'admin',
  'session.import.part': 'admin',
  'session.import.branch.chunk': 'admin',
  'session.import.branch.commit': 'admin',
  'session.import.commit': 'admin',
  'session.import.release': 'admin',
  'session.import.abort': 'admin',
  'session.export.begin': 'admin',
  'session.export.branch.begin': 'admin',
  'session.export.branch.chunk': 'admin',
  'session.export.part': 'admin',
  'session.export.commit': 'admin',
  'session.export.abort': 'admin',
  'session.move.status': 'admin',
  'session.move.preview': 'admin',
  // The Mac bridge (contract-macbridge.ts, docs/box.md): the Mac's main process registers on
  // the box's link and answers its calls; a box thread's own tools are loopback-only (and
  // carry the thread's token); turning the bridge on for a thread lets it act without a box
  // prompt, so it needs approve; only the Mac's own renderer decides and sets the policy.
  'peer.register': 'admin',
  // Whose id a registration is: the box's own say, from its own socket (tc-local).
  'identity.check': 'local',
  'identity.enforce': 'local',
  'identity.clear': 'local',
  'identity.own': 'local',
  // A copy's ask to replace the computer holding an id, filed with the key its data holds; his Allow or Decline from
  // a window or the phone. A given computer's device key reaches none of them.
  'identity.replace.request': 'admin',
  'identity.replace.state': 'admin',
  'identity.replace.allow': 'admin',
  'identity.replace.decline': 'admin',
  'peer.reply': 'admin',
  'peer.chunk': 'admin',
  'peer.progress': 'admin',
  'peer.pull': 'admin',
  // Threads across hosts (contract-crosshost.ts), all on a host's admin link: a
  // runner reporting a settle or a landing to the owner, and the thread.* methods
  // as requests on the box's listener (the Mac asking; the box → Mac direction
  // rides peer.call). The caller is the environment the socket registered as.
  'crossHost.settled': 'admin',
  'crossHost.landing': 'admin',
  'crossHost.status': 'admin',
  'crossHost.child': 'admin',
  'thread.start': 'admin',
  // His computer's call for another, carried by the box (shared/forwarding.ts): judged by kind there and on the target.
  'thread.forward': 'admin',
  // A Mac bridge call for another of his computers (lane N3): judged by kind on the box, by the asker's policy there.
  'bridge.forward': 'admin',
  'thread.spawn': 'admin',
  'thread.send': 'admin',
  'thread.list': 'admin',
  'thread.events': 'admin',
  'thread.check': 'admin',
  'thread.wait': 'admin',
  'thread.interrupt': 'admin',
  'thread.answer': 'admin',
  'thread.pause': 'admin',
  'thread.resume': 'admin',
  'thread.archive': 'admin',
  'thread.adopt': 'admin',
  'thread.read': 'admin',
  'thread.rules': 'admin',
  'thread.join': 'admin',
  'thread.askRule': 'admin',
  // The fleet (lane N2): the box asks `mayAct`'s threads row for the computer behind the socket.
  'thread.fleet': 'admin',
  'thread.claim': 'admin',
  'thread.trial': 'admin',
  // The relay (contract-relay.ts): a host's presence and its relayed lanes' frames, over its own link.
  'peer.presence': 'admin',
  'relay.browserEndpoints': 'admin',
  'relay.frames': 'admin',
  'relay.closed': 'admin',
  'relay.notice': 'admin',
  // Dev servers forwarded to the Mac (contract-ports.ts): a Mac's main process over its admin
  // link, each only from the socket that Mac registered on; the forwards and the switch are the Mac's own.
  'ports.bound': 'admin',
  'ports.open': 'admin',
  'ports.data': 'admin',
  'ports.close': 'admin',
  // One of his own computers' dev servers, offered through the box (lane N4); the box takes it only from an `own` one.
  'ports.offer': 'admin',
  // Work in progress kept on the box (contract-wip.ts): a host's main process, only from the socket it registered on.
  'wip.put': 'admin',
  'ports.forwards': 'local',
  'ports.setForwarding': 'local',
  // The Dev Server button (contract-devservers.ts): ids only; the command comes from the host's own detection.
  'devServer.targets': 'read',
  'devServer.runs': 'read',
  'devServer.log': 'read',
  'devServer.portLog': 'read',
  'devServer.start': 'operate',
  'devServer.stop': 'operate',
  'devServer.restart': 'operate',
  /** A proof seam: an isolated instance's presence, flipped by hand (TEMP_CODE_E2E_PRESENCE=1). */
  'presence.set': 'local',
  'mac.readFile': 'local',
  'mac.listDir': 'local',
  'mac.fetchFile': 'local',
  'mac.run': 'local',
  'mac.writeFile': 'local',
  'macBridge.thread.get': 'read',
  'macBridge.thread.set': 'approve',
  'macBridge.pending': 'local',
  'macBridge.decide': 'local',
  'macBridge.code': 'local',
  'macBridge.policy.get': 'local',
  'macBridge.policy.set': 'local',
  'macBridge.shared.set': 'local',
  'macBridge.showRunning.set': 'local',
  'macBridge.limits.set': 'local',
  'macBridge.computer.set': 'local',
  'macBridge.loadLimit.set': 'local',
  'macBridge.load.get': 'local',
  'macBridge.admitThread': 'local',
  // A key reads what the Mac runs for the hosts it serves (the same commands
  // those threads' transcripts show) and may stop a command, as
  // `session.interrupt` may; the prompts (`macBridge.pending`,
  // `macBridge.decide`) and every setting stay the Mac's own.
  'macBridge.activity': 'read',
  'macBridge.stop': 'operate',
  // Asks answered from afar (D1a, shared/farAsks.ts): a computer's link reports what waits there; his window and
  // phone list and answer on the box, which judges the caller's kind (`farAnswerRefusal`) before the computer does.
  'macBridge.asks.report': 'operate',
  'macBridge.far.list': 'approve',
  'macBridge.far.decide': 'approve',
  // Computer use (contract-computer.ts): the live sessions are anyone's to see; Stop is an act.
  'computer.sessions': 'read',
  'computer.stop': 'operate',
  // his code for a code card answers it, as session.approve does
  'computer.code': 'approve',
  'computer.drive': 'operate',
  // The live preview and live video (contract-video.ts `mayWatch`): `approve` on a client key reaches the
  // box's browser, the picture and the video; a Mac's or a PC's own windows stay its desktop's, whatever the
  // key (computer/preview.ts `previewRefusal`), and leave it as video only by `computer.video.remote`.
  'computer.preview.start': 'approve',
  'computer.preview.ack': 'approve',
  'computer.preview.stop': 'approve',
  'video.open': 'approve',
  'video.close': 'approve',
  'video.paste': 'approve',
  'video.copy': 'approve',
  'video.size': 'approve',
  // who watches this machine, and his Stop, on the watched machine itself (the sign, contract-video.ts)
  'video.watchers': 'local',
  'video.watchers.stop': 'local',
  'computer.proofHold': 'local',
  // The thread's computer history: pictures of the person's windows and what was read off them, this desktop's alone.
  'computer.history.read': 'local',
  'computer.history.step': 'local',
  // Settings → Computer use: this Mac's own values, read and set by its desktop alone.
  'computer.settings.get': 'local',
  'computer.settings.set': 'local',
  'computer.verdicts.forget': 'local',
  'computer.permissions': 'local',
  'computer.service.retry': 'local',
  // The Mac's remembered approvals (contract-macbridge-rules.ts): only its own renderer.
  'macBridge.rules.list': 'local',
  'macBridge.rules.forget': 'local',
  // Interactive jobs on the Mac (contract-macjobs.ts): a box thread's own, like mac.run.
  'mac.jobWrite': 'local',
  'mac.jobRead': 'local',
  'mac.jobSignal': 'local',
  'mac.jobClose': 'local',
  // Deploy and publish from the app (contract-host.ts): a deploy of the box
  // is asked over its link under an admin key; the Mac release signs and
  // uploads from this machine and is this machine's renderer's alone.
  'host.deployStatus': 'admin',
  'host.deploy': 'admin',
  'host.log': 'admin',
  'host.publishStatus': 'local',
  'host.publish': 'local',
  'host.publishStop': 'local',
  'host.releaseCheckout.set': 'local',
  // Devices on a Mac (contract-hostdevices.ts): what the Mac runs for its threads; anyone with a key may look, operate acts on a simulator.
  'host.devices.hosts': 'read',
  'host.devices': 'read',
  'host.devices.watch': 'read',
  'host.devices.unwatch': 'read',
  'host.simulator.shutdown': 'operate',
  'host.simulator.delete': 'operate',
  'host.device.openXcode': 'operate',
  // Saved hosts and their keys never leave this machine (thread K1).
  'remote.environments.list': 'local',
  'deploy.master': 'local',
  'remote.environments.add': 'local',
  'remote.environments.update': 'local',
  'remote.environments.remove': 'local',
  'remote.environments.ticket': 'local',
  // A ticket for the caller's own key, what POST /api/ticket gives any client key.
  'remote.ticket': 'read',
  'remote.environments.pair': 'local',
  // Work (contract-work.ts): the switch (read, and admin to set), the bridge's
  // two tool methods (local), and each pillar's own rows from its contract file.
  ...WORK_CAPS,
  // Servers: every one needs `approve`, so a thread's shell on the local socket reaches none of it (contract-servers.ts)
  ...SERVERS_CAPS,
  // Model tests (contract-modelTests.ts): reads read, every write admin and his own press besides (modelTests/rpc.ts).
  ...MODEL_TESTS_CAPS,
  // Computers set up from the giver (contract-devices.ts): the claim is an old admin key's, the move is the box's own.
  ...DEVICES_CAPS
}

/** The capability one request needs: the table row, plus the param-level
 *  rule of session.create (a full-access thread skips every prompt, so it
 *  needs approve; born a master is operate, as session.setMaster is). */
export function requiredCapability(req: { method: ClientRequest['method']; params?: unknown }): MethodCapability {
  if (req.method === 'session.create') {
    const params = req.params as { permission?: string } | undefined
    if (params?.permission === 'auto') return 'approve'
  }
  // A pull that takes the grant over moves its refresher: the giver's alone.
  if (req.method === 'accounts.pull' && (req.params as { takeOver?: unknown } | undefined)?.takeOver) return 'give'
  // A setup link's pairing hands a computer its way in: the giver's alone.
  if (req.method === 'remote.pairings.create' && (req.params as { setup?: unknown } | undefined)?.setup) return 'give'
  return METHOD_CAPABILITY[req.method]
}

/** `read` is implied; `admin` covers everything but `give`, `device`, `pending` and `own`. */
export function allows(caps: Iterable<Capability>, need: Capability): boolean {
  if (need === 'read') return true
  for (const cap of caps) if (cap === need || (cap === 'admin' && need !== 'give' && need !== 'device' && need !== 'pending' && need !== 'own')) return true
  return false
}

/**
 * The admin-tier methods a given computer's key may call: its peer link
 * (register, answers to the box's calls, presence, relayed lanes, forwarded
 * ports, cross-host reports), the account pull (the box hands it only what
 * its manifest admits) and headroom, the sync followers (rules, the store,
 * project settings, links, Away read through `read` rows), and its own
 * letters and setup record. Nothing that mints, pairs, changes policy, writes add-ons,
 * moves credentials or reads an owner session.
 */
export const DEVICE_METHODS: ReadonlySet<string> = new Set([
  'peer.register',
  'peer.reply',
  'peer.chunk',
  'peer.progress',
  'peer.pull',
  'peer.presence',
  'relay.browserEndpoints',
  'relay.frames',
  'relay.closed',
  'relay.notice',
  'ports.bound',
  'ports.open',
  'ports.data',
  'ports.close',
  'ports.offer',
  'crossHost.settled',
  'crossHost.landing',
  'crossHost.status',
  'crossHost.child',
  'accounts.pull',
  'accounts.headroom',
  'catalog.exchange',
  'devices.challenge',
  'devices.mail',
  'devices.ack',
  'devices.ticket',
  'devices.run',
  'devices.rekeyStep',
  // its own want's outcome (fleet/wants.ts): a managed or given computer takes Docket's updates too
  'fleet.report'
])

/** All a pending key's socket may call (it reaches `/api/setup/*` over HTTP). */
export const PENDING_METHODS: ReadonlySet<string> = new Set(['devices.mail', 'devices.challenge'])

/** Refused to a given computer's key whatever else it holds: LifeOS tokens and the methods that carry a credential. */
export const DEVICE_REFUSED: ReadonlySet<string> = new Set([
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
  'accounts.refreshLocal'
])

/**
 * Whether a remote principal may make this request: the one check every
 * ingress runs (the listener's sockets, relayed lanes, the HTTP routes).
 * Null when it may; otherwise the refusal's words.
 */
export function capabilityRefusal(caps: readonly Capability[], req: { method: ClientRequest['method']; params?: unknown }): string | null {
  const need = requiredCapability(req)
  if (need === 'local') return `forbidden: ${req.method} is local-only`
  if (caps.includes('pending')) return PENDING_METHODS.has(req.method) ? null : `forbidden: ${req.method} waits for Allow on the giver`
  if (caps.includes('own')) {
    if (OWN_DENIED.has(req.method)) return `forbidden: ${req.method} is not for one of his own computers`
    if (need === 'admin') return OWN_ALLOWED.has(req.method) ? null : `forbidden: ${req.method} needs admin`
    if (need === 'give') return `forbidden: ${req.method} needs give`
    return allows(caps.filter((c) => c !== 'admin'), need) ? null : `forbidden: ${req.method} needs ${need}`
  }
  if (caps.includes('device')) {
    if (DEVICE_REFUSED.has(req.method)) return `forbidden: ${req.method} is not for a given computer`
    if (need === 'admin') return DEVICE_METHODS.has(req.method) ? null : `forbidden: ${req.method} needs admin`
    if (need === 'give') return `forbidden: ${req.method} needs give`
    return allows(caps.filter((c) => c !== 'admin'), need) ? null : `forbidden: ${req.method} needs ${need}`
  }
  return allows(caps, need) ? null : `forbidden: ${req.method} needs ${need}`
}

/**
 * The most access a key may give a thread it starts: none above `edits`
 * unless it may approve, judged as the door judges an asked `auto` (a
 * device key's admin counts for nothing). Undefined: no ceiling. Every start
 * a key reaches holds to it, its default included (shared/defaults.ts
 * `newThreadPermission`).
 */
export function accessCeiling(caps: readonly Capability[]): 'edits' | undefined {
  return capabilityRefusal(caps, { method: 'session.create', params: { permission: 'auto' } }) ? 'edits' : undefined
}

/** Whether a saved environment's key opens a peer link: an admin key, or a given computer's device key. */
export const opensPeerLink = (caps: readonly Capability[]): boolean => caps.includes('device') || allows(caps, 'admin')

/** Parse a stored or requested cap list; unknown names and `own` (the box's word, never a key row's) are dropped, `read` is always present, sorted. */
export function normalizeCaps(input: Iterable<string>): Capability[] {
  const set = new Set<Capability>(['read'])
  for (const cap of input) if (cap !== 'own' && (CAPABILITIES as readonly string[]).includes(cap)) set.add(cap as Capability)
  return [...set].sort()
}

export const isCapability = (value: string): value is Capability =>
  (CAPABILITIES as readonly string[]).includes(value)

/** Who a socket or request belongs to. `local` is this host itself: its own
 *  in-process calls, and the loopback socket (`socket`: the principal was
 *  born of a socket, which any process on the machine can open, so it is
 *  nobody's until it proves whose, `bareLocal` below; `thread`: the thread
 *  whose shell opened it, named by tc-local, so what it writes is stamped
 *  that thread's, never his; `ownWindow`: the socket said this boot's
 *  window secret, windowProof.ts, which only the app's own window can
 *  know; `ownerKey`: it said an isolated copy's owner key, which exists
 *  only where the data is not his, src/main/ownerKey.ts). A remote caller
 *  carries the key row it resolved to. */
export type Principal =
  | { kind: 'local'; thread?: string; ownWindow?: true; socket?: true; ownerKey?: true }
  | {
      kind: 'remote'
      keyId: string
      name: string
      audience: 'client' | 'mcp'
      caps: Capability[]
      /** The browser session behind a cookie-authenticated caller, if any. */
      sessionId?: string
      /** A relayed lane's carrier (the box's env id): its caps are the carrier's word, so this host checks the method against RELAY_METHODS itself. */
      via?: string
      /** A ticket a device key's proved socket minted (`devices.ticket`): the env id that proof bound, carried to the socket the ticket opens. */
      provedEnv?: string
      /** A lane the box relays from one of his own computers (relayServe.ts): `provedEnv` is that computer, on the box's word. */
      ownLane?: true
      /** A relayed lane from the giver's window or his phone, on the box's word: the column its manage rows are asked in (shared/manage.ts). */
      farCaller?: 'giver' | 'phone'
      /** A ticket minted over a socket (`remote.ticket`): its socket is a window's whatever its upgrade carries,
       *  never a peer endpoint, so it holds no more than the socket that asked for it. */
      windowTicket?: true
      /** What paired the key, when it said (`PairBody.client`) */
      client?: import('./contract-remote').KeyClient
    }

export const LOCAL_PRINCIPAL: Principal = { kind: 'local' }

/**
 * What a local socket acts with until it proves it is his window: what a key that reads and operates may do, and
 * nothing that answers, grants, sends or sets in his name. The port proves nothing (any process of the machine
 * opens it, a thread's shell among them), so the socket is held as such a key would be (localCaller.ts).
 */
export const BARE_LOCAL_CAPS: readonly Capability[] = ['read', 'operate']

/**
 * A local socket that has not proved it is his: born of the socket and marked by neither word. The host's own
 * in-process calls (`LOCAL_PRINCIPAL`, a `{ kind: 'local' }` made in code) were never a socket and are never bare.
 */
export const bareLocal = (principal: Principal): boolean =>
  principal.kind === 'local' && principal.socket === true && principal.ownWindow !== true && principal.ownerKey !== true

/** The caps a principal's requests are judged by: a key's own, the host's for its window and its own calls, a reader and operator's for a bare local socket. */
export function actingCaps(principal: Principal): Capability[] {
  if (principal.kind !== 'local') return principal.caps
  return bareLocal(principal) ? [...BARE_LOCAL_CAPS] : [...LOCAL_CAPS]
}

/**
 * The caps a hello frame reports for a principal. A local socket hears the host's whole list, as it always has:
 * the hello goes before the window can say its secret, the window reads its controls from it, and the box's
 * installed deploy probe asks for `admin` in it. It grants nothing: every request is judged by `actingCaps`.
 */
export function principalCaps(principal: Principal): Capability[] {
  return principal.kind === 'local' ? [...LOCAL_CAPS] : principal.caps
}
