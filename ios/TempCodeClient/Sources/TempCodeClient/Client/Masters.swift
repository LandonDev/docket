import Foundation
import TempCodeContract

// The Masters page's feed on this host (docs/agents/ios-client.md "The
// Masters page"): `batch.masters` when a socket opens, when the page opens,
// every 45 s while it shows, and once a second after a burst of the pushes
// that move a master while it shows. Re-asking is the rule, not the desktop's
// fold: a socket that asked for a board stops hearing the whole `batch` push
// for the masters it does not watch. The briefs stay as last heard for the
// app's run, a host out of reach too. The rules are Rendering/MastersPage.swift.

/// One host's masters as this phone last heard them.
public struct MastersHeard: Equatable, Sendable {
    public var briefs: [MasterBrief] = []
    /// The host answered `batch.masters` once in this run, or refused it (a host reached only through another's
    /// relay may): until then the page shows bones for it.
    public var answered = false
    /// The host's last whole word of its threads in other hosts' batches (`MasterBriefs.out`), from its last answer;
    /// nil until it answers. Laid over those masters' threads (`MastersPage.reconciled`), as the desktop does.
    public var out: [MasterBriefs.Out]?
    /// The failures he has seen on this phone, by master: his press on the master, or Run again sent.
    public var seen: [String: HeldMaster.Seen] = [:]

    public init() {}

    /// The briefs as the rules read them.
    public var held: [HeldMaster] { briefs.map { HeldMaster($0, seen: seen[$0.id] ?? .init()) } }
}

extension EnvironmentClient {
    /// How often the page asks again while it shows (the board's renew).
    public static let mastersRenewMs = 45_000
    /// How long after a push the page asks: a burst of pushes is one ask.
    public static let mastersSettleMs = 1_000
    /// The same, while no list of masters shows.
    public static let mastersAwayMs = 5_000

    /// `batch.masters` once. True when the host answered. A host that refuses it (one reached through another's
    /// relay may) lists nothing and says nothing; one whose link is down keeps what it last said.
    @discardableResult
    public func loadMasters() async -> Bool {
        guard await socket.isOpen else { return false }
        do {
            let answer = try await request(Methods.BatchMasters.self, .init())
            var next = masters
            next.briefs = answer.masters
            next.out = answer.out
            next.answered = true
            if next != masters { masters = next }
            mastersReadAt = Int(Date.now.timeIntervalSince1970 * 1000)
            // A step that no longer stands failed lets its Run again receipt go: failing again is a new order. A brief
            // names only the newest failed step, so with one standing the board, which knows them all, settles.
            for brief in answer.masters { settleOrders(masterId: brief.id, steps: OrderReceipts.mastersSteps(failedStep: brief.failedStep?.name), reviews: nil) }
            return true
        } catch {
            switch error {
            case TransportError.notConnected, TransportError.closed, TransportError.cancelled: break
            // An older host that does not serve the read lists nothing; a host reached through a relay is asked as
            // any other (the relay carries the method).
            default: if !masters.answered { masters.answered = true }
            }
            return false
        }
    }

    /// The page came on screen or left it. On screen: ask now, then every 45 s, and a second after a push.
    public func showMasters(_ shown: Bool) {
        guard shown != mastersShown else { return }
        mastersShown = shown
        mastersRenew?.cancel()
        mastersRenew = nil
        mastersLater?.cancel()
        mastersLater = nil
        guard shown else { return }
        let clock = clock
        mastersRenew = Task { [weak self] in
            while !Task.isCancelled {
                await self?.loadMasters()
                do { try await clock.sleep(ms: Double(Self.mastersRenewMs)) } catch { return }
            }
        }
    }

    /// A push that can move a master (a meta, a batch, notes, a thread gone, its batch's finish, a line read late): while the page shows, one ask a second
    /// after the first of a burst. Off screen only a batch's own push asks, once in `mastersAwayMs`: what a master raised counts on the
    /// Needs You tab, which is never off screen.
    func mastersHeard(_ push: ServerPush) {
        guard mastersLater == nil else { return }
        switch push {
        case .batch, .batchDelta: break
        case .sessions, .notes, .sessionRemoved, .masterEta, .masterLine: guard mastersShown else { return }
        default: return
        }
        let clock = clock
        let settle = mastersShown ? Self.mastersSettleMs : Self.mastersAwayMs
        mastersLater = Task { [weak self] in
            do { try await clock.sleep(ms: Double(settle)) } catch { return }
            guard let self else { return }
            self.mastersLater = nil
            await self.loadMasters()
        }
    }

    /// His press on a master: he has seen its failed step and its failed turn, so neither calls him again here.
    public func sawMaster(_ masterId: String) {
        guard let brief = masters.briefs.first(where: { $0.id == masterId }) else { return }
        let seen = HeldMaster.Seen(step: MastersPage.stepToken(brief), turn: MastersPage.turnToken(brief))
        if masters.seen[masterId] != seen { masters.seen[masterId] = seen }
    }

    /// Run again went to the master: that step's failure leaves the page until the step fails again.
    public func sawMasterStep(_ masterId: String) {
        guard let brief = masters.briefs.first(where: { $0.id == masterId }) else { return }
        masters.seen[masterId, default: .init()].step = MastersPage.stepToken(brief)
    }

    /// Run again on a failed step: the board's own words to the master, on the receipt the board reads too (`order`);
    /// once the host has taken it, the step's failure is seen. A refusal, or no answer, leaves the line. Nil: the
    /// receipt holds the press and nothing was sent.
    @discardableResult
    public func runStepAgain(masterId: String, step: String) async -> OrderReceipts.Answer? {
        let answer = await order(OrderReceipts.Key(masterId: masterId, ask: .step(step)), text: MasterBoard.runAgainWords(step))
        if answer == .taken { sawMasterStep(masterId) }
        return answer
    }
}

extension ClientRegistry {
    /// Every host's masters as last heard, in the hosts' order, each host's own word of its threads in the others'
    /// batches laid over them.
    public var mastersByHost: [HostMasters] {
        let clients = ordered
        let outs = clients.compactMap { client in client.masters.out.map { (hostId: client.environment.id, out: $0) } }
        let held = clients.map { client in
            HostMasters(hostId: client.environment.id, masters: client.masters.held.map { cleared($0, home: client) })
        }
        return MastersPage.reconciled(held, outs: outs)
    }

    /// The master with what he put away of it by hand, read off its threads' own records on the hosts that run them. Only
    /// a thread that asks is looked at, so a page of quiet masters follows no thread.
    private func cleared(_ held: HeldMaster, home: EnvironmentClient) -> HeldMaster {
        var out = held
        out.cleared = MastersPage.cleared(
            held.brief,
            hostId: home.environment.id,
            metaOf: { self.client($0)?.session($1) },
            askersOf: { self.client($0)?.children(of: $1).filter { $0.status == .waiting } ?? [] }
        )
        return out
    }

    /// The page shows or left: every host asks, or stops asking.
    public func showMasters(_ shown: Bool) {
        for client in ordered { client.showMasters(shown) }
    }

    /// Pull to refresh: every host in reach asks again, together.
    public func refreshMasters() async {
        await withTaskGroup(of: Void.self) { group in
            for client in ordered { group.addTask { await client.loadMasters() } }
        }
    }
}

extension MastersPage {
    /// Bones: no row is known, and some host has yet to answer once: one in reach that has not, or one still making
    /// its first connection. A host out of reach is not waited for.
    public static func loading(rowsEmpty: Bool, hosts: [(transport: TransportState, answered: Bool)]) -> Bool {
        rowsEmpty && hosts.contains { !$0.answered && ($0.transport == .open || $0.transport == .connecting) }
    }
}
