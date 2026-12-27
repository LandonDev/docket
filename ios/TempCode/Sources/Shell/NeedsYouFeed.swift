import Foundation
import Observation
import SwiftUI
import TempCodeClient
import TempCodeContract

/// What Needs You lists (`NeedsList`), read off every screen's body: the list, the tab's count and the app's badge are
/// this one array. It is read again when a computer says something that can move it, many pushes as one read, and
/// written only when a row would differ, so a working thread's stream draws nothing here.
@MainActor @Observable
final class NeedsYouFeed {
    static let shared = NeedsYouFeed()

    /// The rows on screen. A question's row stands once its question is read, so it comes whole and never grows.
    private(set) var rows: [NeedsList.Row] = []
    /// The question or approval each waiting thread stands on, by row.
    private(set) var asks: [String: NeedAsk] = [:]
    /// How many things need him: the tab's count. Its own value, so the tab bar is drawn again only when it moves.
    private(set) var count = 0

    @ObservationIgnored private weak var registry: ClientRegistry?
    @ObservationIgnored private var following: Task<Void, Never>?
    @ObservationIgnored private var due: Task<Void, Never>?
    /// The thread's `updatedAt` its ask was read at: a second question on it reads again.
    @ObservationIgnored private var askedAt: [String: Int] = [:]
    /// Every row, the ones whose question is still being read too.
    @ObservationIgnored private var listed: [NeedsList.Row] = []
    /// The rows whose question is out, for as long as they may wait for it.
    @ObservationIgnored private var unread: Set<String> = []
    /// Rows he has just cleared, hidden until their computer says so, or until it refuses.
    @ObservationIgnored private var hidden: Set<String> = []
    /// Told each time the count moves (the app icon's badge).
    @ObservationIgnored var counted: (Int) -> Void = { _ in }
    /// Told after each read: a notice may tell of something just met (`NoticeSweep`).
    @ObservationIgnored var wasRead: () -> Void = {}

    private init() {}

    func follow(_ registry: ClientRegistry) {
        guard following == nil else { return }
        self.registry = registry
        read()
        following = Task { [weak self] in
            while !Task.isCancelled {
                await withCheckedContinuation { (moved: CheckedContinuation<Void, Never>) in
                    withObservationTracking { self?.watched() } onChange: { moved.resume() }
                }
                self?.soon()
                await Task.yield()
            }
        }
    }

    /// What can move the list beside a thread's own push: a thread come or gone, a master's word, the Outbox, a press on it.
    private func watched() {
        guard let registry else { return }
        for client in registry.ordered {
            _ = client.listedSessions
            _ = client.masters
            guard client.work.isOn else { continue }
            _ = client.work.items
            _ = client.work.requests
        }
        _ = OutboxPresses.shared.wait
    }

    /// A read after a beat: a burst of pushes is one read.
    func soon() {
        guard due == nil else { return }
        due = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(80))
            self?.due = nil
            self?.read()
        }
    }

    /// The list as every computer has it now. The threads are the stores' own, never a list screen's later copy.
    func read() {
        guard let registry else { return }
        let clients = registry.ordered
        let entries = OutboxEntries.of(clients).filter { !OutboxPresses.shared.hides($0) }
        let masters = Dictionary(registry.mastersForShell.map { ($0.hostId, $0.masters) }, uniquingKeysWith: { a, _ in a })
        let hosts = clients.map { client in
            let held = masters[client.environment.id] ?? []
            var landed: [String: [String: Int]] = [:]
            for master in held { if let at = client.batchState(master.id)?.landedAt { landed[master.id] = at } }
            return NeedsList.Host(id: client.environment.id, sessions: client.currentSessions, masters: held, landed: landed)
        }
        let all = NeedsList.rows(hosts, held: entries, requests: OutboxEntries.requests(clients), limits: LimitStops.read(clients).lines, now: Int(Date.now.timeIntervalSince1970 * 1000))
        // A cleared row stays hidden only while its computer still lists it: the next need on that thread shows.
        hidden.formIntersection(all.map(\.id))
        let next = all.filter { !hidden.contains($0.id) }
        listed = next
        if count != next.count {
            count = next.count
            counted(count)
        }
        readAsks(clients)
        show()
        wasRead()
    }

    private func show() {
        let next = NeedsList.shown(listed, before: rows, unread: unread)
        if next != rows { withAnimation(Motion.rowAppear) { rows = next } }
    }

    private func readAsks(_ clients: [EnvironmentClient]) {
        let waiting = listed.filter { $0.kind == .asks }
        let ids = Set(waiting.map(\.id))
        if asks.keys.contains(where: { !ids.contains($0) }) { asks = asks.filter { ids.contains($0.key) } }
        askedAt = askedAt.filter { ids.contains($0.key) }
        unread.formIntersection(ids)
        for row in waiting where askedAt[row.id] != row.at {
            guard let session = row.sessionId, let client = clients.first(where: { $0.environment.id == row.environmentId }) else { continue }
            askedAt[row.id] = row.at
            unread.insert(row.id)
            Task { [weak self] in
                try? await Task.sleep(for: Self.longest)
                self?.land(row)
            }
            Task { [weak self] in
                let ask = NeedAsk.of(await client.peekTail(session, limit: Self.tail))
                guard let self, self.askedAt[row.id] == row.at else { return }
                // Nothing found with the computer out of reach: read again once it answers.
                if ask == nil, client.status.transport != .open { self.askedAt[row.id] = nil }
                if self.asks[row.id] != ask { self.asks[row.id] = ask }
                self.land(row)
            }
        }
    }

    /// The row's question came, or took too long: the row stands with what it has.
    private func land(_ row: NeedsList.Row) {
        guard askedAt[row.id] == nil || askedAt[row.id] == row.at, unread.remove(row.id) != nil else { return }
        show()
    }

    /// How long a new row waits for its question.
    private static let longest = Duration.seconds(2)

    /// How far back a thread's ask is looked for: subagents' rows and status lines can follow it.
    private static let tail = 60

    // MARK: - clearing

    /// Puts a need away without doing what it asks. A held act stays in the Outbox and a question stays in its thread.
    func clear(_ row: NeedsList.Row) {
        guard let client = registry?.client(row.environmentId) else { return }
        switch row.kind {
        case .step: client.sawMasterStep(row.sessionId ?? "")
        case .turn: client.sawMaster(row.sessionId ?? "")
        case .item(let id, _):
            hide(row)
            Task {
                do {
                    try await client.clearNeed(row.sessionId ?? "", id: id)
                    FleetToastCenter.shared.post(note: Self.clearedWords)
                } catch { refused(row, error) }
            }
        default:
            guard let items = NeedsList.clear(row) else { return }
            hide(row)
            Task {
                do {
                    try await client.clearNeeds(items)
                    FleetToastCenter.shared.post(note: Self.clearedWords) { [weak self] in self?.bringBack(row, items: items, client: client) }
                } catch { refused(row, error) }
            }
        }
        soon()
    }

    static let clearedWords = "Needs you cleared"

    private func hide(_ row: NeedsList.Row) {
        hidden.insert(row.id)
        read()
    }

    private func bringBack(_ row: NeedsList.Row, items: [Methods.SessionClearNeed.Params.Item], client: EnvironmentClient) {
        hidden.remove(row.id)
        Task {
            do { try await client.clearNeeds(items, undo: true) } catch { FleetToastCenter.shared.post(message: ActionError.wrap(error).message) }
            soon()
        }
    }

    private func refused(_ row: NeedsList.Row, _ error: any Error) {
        hidden.remove(row.id)
        read()
        FleetToastCenter.shared.post(message: ActionError.wrap(error).message)
    }

    /// Why this phone may not clear it now; nil when it may.
    func clearBlock(_ row: NeedsList.Row) -> ActionBlock? {
        guard let client = registry?.client(row.environmentId) else { return nil }
        return switch row.kind {
        case .item: client.operateBlock
        case .step, .turn: nil
        default: client.approveBlock
        }
    }
}
