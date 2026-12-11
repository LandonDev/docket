import Foundation
import Observation
import TempCodeContract

// The accounts a thread spends from, as the phone reads them: the desktop's
// lib/accountScope.ts, lib/headroom.ts and accountScore.ts `windowShare`
// folded into pure rules, one observable holder per host for the snapshot,
// and the four calls (docs/IOS-DESIGN.md "The account chip and menu").

/// The providers whose threads name an account (the desktop's ROUTED_PROVIDERS).
public enum RoutedProvider: String, Sendable, Hashable, CaseIterable {
    case claude
    case codex
    /// Meta Model API keys: a catalog row whose vendor is Meta, under either harness.
    case meta

    /// The provider a thread's accounts come from (shared/accounts.ts
    /// `routedProviderOf`): `meta` for a row the catalog marks as Meta's,
    /// whatever the harness; else the harness when the gateway routes it.
    /// Until the host's catalog has landed a row reads as its harness.
    public init?(provider: ProviderId, model: String?, catalog: Catalog?) {
        if let model, catalog?[provider.rawValue]?.models.first(where: { $0.id == model })?.vendor == .meta {
            self = .meta
            return
        }
        switch provider {
        case .claude: self = .claude
        case .codex: self = .codex
        default: return nil
        }
    }

    /// Whether a thread of this harness names an account at all (a Meta row
    /// runs under claude or codex, so the harness answers this alone).
    public static func routes(_ harness: ProviderId) -> Bool {
        switch harness {
        case .claude, .codex: true
        default: false
        }
    }

}

/// The provider a thread's account is picked for (shared/accounts.ts
/// `pickedProviderOf`), keyed by its id: a routed provider, or a harness
/// that keeps its own logins (Muse Code, Antigravity) once the host's
/// snapshot lists accounts for it. The snapshot decides, so the next such
/// provider needs no edit here.
public struct PickedProvider: RawRepresentable, Sendable, Hashable {
    public let rawValue: String

    public init(rawValue: String) { self.rawValue = rawValue }
    public init(_ routed: RoutedProvider) { rawValue = routed.rawValue }

    public static let claude = PickedProvider(.claude)
    public static let codex = PickedProvider(.codex)
    public static let meta = PickedProvider(.meta)

    /// The gateway's provider when it is one; nil for a harness with its own logins.
    public var routed: RoutedProvider? { RoutedProvider(rawValue: rawValue) }

    /// A thread keeps its account and moves only by his pick (shared/accounts.ts
    /// `isHeldProvider`): Antigravity, whose Google accounts nothing routes by itself.
    public var held: Bool { Self.holds(ProviderId(rawValue: rawValue)) }

    /// The same rule read off a thread's harness, before the host's accounts land.
    public static func holds(_ harness: ProviderId) -> Bool { harness == .antigravity }

    /// Harnesses whose logins the host lists but no thread names (the
    /// desktop's PICKED_PROVIDERS leaves Cursor out).
    static let listedOnly: Set<ProviderId> = [.cursor]

    /// A Meta row or a routed harness as `RoutedProvider` reads it; else the
    /// harness itself when the host's snapshot lists accounts for it.
    public init?(provider: ProviderId, model: String?, catalog: Catalog?, accounts: AccountsSnapshot?) {
        if let routed = RoutedProvider(provider: provider, model: model, catalog: catalog) {
            self.init(routed)
            return
        }
        guard !Self.listedOnly.contains(provider), accounts?.providers[provider.rawValue] != nil else { return nil }
        self.init(rawValue: provider.rawValue)
    }

    /// The provider's accounts a thread on `host` (its environment id) may
    /// spend: a login that names a host works only there (an Antigravity
    /// account stays on the computer that signed in). An older host's
    /// snapshot may have no entry for the provider at all.
    public func accounts(in snapshot: AccountsSnapshot, host: String) -> ProviderAccounts {
        guard let all = snapshot.providers[rawValue] else { return ProviderAccounts(pinned: nil, profiles: [], reports: []) }
        let profiles = all.profiles.filter { $0.host == nil || $0.host == host }
        guard profiles.count < all.profiles.count else { return all }
        let names = Set(profiles.map(\.name))
        return ProviderAccounts(
            pinned: all.pinned.flatMap { names.contains($0) ? $0 : nil },
            profiles: profiles,
            reports: all.reports.filter { names.contains($0.profileName) },
            note: all.note,
            headroom: all.headroom?.filter { names.contains($0.key) }
        )
    }

    /// Whether a project or workspace can pin it: the host's `setAccounts`
    /// pins name the provider (contract-m3a.ts AccountPinsSchema). Read off
    /// the generated type, so a provider the pins gain is pinnable with no
    /// edit here; until then its account is picked per thread.
    public var pinnable: Bool {
        AccountPinsWire.encode([rawValue: "probe"], as: Methods.ProjectSetAccounts.Params.Pins.self)
            .flatMap { AccountPinsWire.decode($0) }?[rawValue] != nil
    }
}

/// Pins as the generated `setAccounts` params carry them: a JSON round
/// trip, so every provider the contract's pins name goes to the host and
/// one they lack is dropped, not sent to be refused.
enum AccountPinsWire {
    static func encode<P: Codable>(_ pins: AccountPins, as: P.Type) -> P? {
        (try? JSONEncoder().encode(pins)).flatMap { try? JSONDecoder().decode(P.self, from: $0) }
    }

    static func decode<P: Codable>(_ pins: P) -> AccountPins? {
        (try? JSONEncoder().encode(pins)).flatMap { try? JSONDecoder().decode(AccountPins.self, from: $0) }
    }
}

/// A pin level, or the thread's own route: the three segments of the menu.
public enum AccountScopeKind: String, Sendable, Hashable, CaseIterable, Identifiable {
    case thread
    case project
    case workspace

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .thread: "This thread"
        case .project: "Project"
        case .workspace: "Workspace"
        }
    }
}

/// Where a thread's account comes from (lib/accountScope.ts `scopeOf`).
public struct AccountScope: Sendable, Hashable {
    public struct Inherited: Sendable, Hashable {
        public let name: String
        public let level: AccountScopeKind
        /// The project's or workspace's name.
        public let from: String

        public init(name: String, level: AccountScopeKind, from: String) {
            self.name = name
            self.level = level
            self.from = from
        }
    }

    public let provider: PickedProvider
    /// The project's pin, else the workspace's, else nil.
    public let inherited: Inherited?
    /// `session.account`: the host's expected or live pick.
    public let current: String?

    public init(provider: PickedProvider, inherited: Inherited?, current: String?) {
        self.provider = provider
        self.inherited = inherited
        self.current = current
    }

    /// The account to show: the current one, else the pin that will apply.
    public var shown: String? { current ?? inherited?.name }

    /// "From project billing-page", "From workspace cosmic-web"; nil for Auto,
    /// whose own row already says what it does.
    public var sourceLine: String? {
        guard let inherited else { return nil }
        return "From \(inherited.level.rawValue) \(inherited.from)"
    }

    /// nil for a provider whose threads name no account. The provider
    /// follows the thread's model through the catalog, and a harness with its
    /// own logins counts once the host's snapshot lists them; the workspace
    /// is the project's, else the session's own.
    public static func of(_ session: SessionMeta, projects: [ProjectMeta], workspaces: [WorkspaceMeta], catalog: Catalog?, accounts: AccountsSnapshot? = nil) -> AccountScope? {
        guard let provider = PickedProvider(provider: session.provider, model: session.model, catalog: catalog, accounts: accounts) else { return nil }
        let (project, workspace) = context(of: session, projects: projects, workspaces: workspaces)
        var inherited: Inherited?
        if let project, let name = project.accountPins?[provider.rawValue] {
            inherited = Inherited(name: name, level: .project, from: project.name)
        } else if let workspace, let name = workspace.accountPins?[provider.rawValue] {
            inherited = Inherited(name: name, level: .workspace, from: workspace.name)
        }
        return AccountScope(provider: provider, inherited: inherited, current: session.account)
    }

    /// The project and workspace a thread's pins come from.
    public static func context(of session: SessionMeta, projects: [ProjectMeta], workspaces: [WorkspaceMeta]) -> (project: ProjectMeta?, workspace: WorkspaceMeta?) {
        let project = session.projectId.flatMap { id in projects.first { $0.id == id } }
        let workspaceId = project?.workspaceId ?? session.workspaceId
        let workspace = workspaceId.flatMap { id in workspaces.first { $0.id == id } }
        return (project, workspace)
    }
}

/// The nickname, else the email's local part, else the name's local part, else the name.
public enum AccountName {
    public static func short(_ profile: AccountProfile) -> String {
        if let nickname = profile.nickname, !nickname.isEmpty { return nickname }
        return short(raw: profile.email ?? profile.name)
    }

    /// "work@example.com" → "work"; a name without @ stays.
    public static func short(raw name: String) -> String {
        guard let at = name.firstIndex(of: "@"), at > name.startIndex else { return name }
        return String(name[..<at])
    }

    /// The short name of `name` through the snapshot's profile when it has one.
    public static func short(_ name: String, in accounts: ProviderAccounts?) -> String {
        guard let profile = accounts?.profiles.first(where: { $0.name == name }) else { return short(raw: name) }
        return short(profile)
    }

    /// The chip's label: the shown account's short name, nil for Auto.
    public static func chipLabel(scope: AccountScope, accounts: ProviderAccounts?) -> String? {
        scope.shown.map { short($0, in: accounts) }
    }
}

/// One account's bar and words (lib/headroom.ts and accountScore.ts
/// `windowShare`, folded into one reading): the least room among the usage
/// windows the thread's model spends, unless the account is throttled or
/// its sign-in lapsed.
public struct HeadroomLook: Sendable, Hashable {
    public enum Tone: Sendable, Hashable {
        case none
        case success
        case warning
        case destructive
    }

    /// 0...1 of the bar.
    public let fraction: Double
    public let tone: Tone
    /// "in 2h 14m", "rate limited for 39m", "no usage yet"; nil when nothing to say.
    public let stamp: String?
    /// "work: 61 percent left, refills in 2 hours 14 minutes".
    public let accessibility: String
    /// False for an API key with room: pay as you go has no share to draw.
    public let bar: Bool

    public init(fraction: Double, tone: Tone, stamp: String?, accessibility: String, bar: Bool = true) {
        self.fraction = fraction
        self.tone = tone
        self.stamp = stamp
        self.accessibility = accessibility
        self.bar = bar
    }

    /// Below this share of a window the bar turns warning; below `destructiveBelow`, destructive.
    public static let warningBelow = 0.25
    public static let destructiveBelow = 0.05

    public static func of(profile: String, model: String?, provider: PickedProvider, accounts: ProviderAccounts, now: Int) -> HeadroomLook {
        let shortName = AccountName.short(profile, in: accounts)
        let report = accounts.reports.first { $0.profileName == profile }
        let headroom = accounts.headroom?[profile]
        let throttledUntil = headroom?.throttledUntil.flatMap { $0 > now ? $0 : nil }
        if throttledUntil != nil || report?.rateLimit != nil {
            let until = throttledUntil ?? report?.rateLimit?.until
            let stamp = until.map { "rate limited for \(Self.until($0, now: now))" } ?? "rate limited"
            let spoken = until.map { "\(shortName): rate limited, picks again in \(Self.spoken($0, now: now))" } ?? "\(shortName): rate limited"
            return HeadroomLook(fraction: 0, tone: .destructive, stamp: stamp, accessibility: spoken)
        }
        // An API key has no usage windows: its bar shows only a throttle or a revoked key.
        let key = provider == .meta || accounts.profiles.first(where: { $0.name == profile })?.kind == .key
        if report?.expired == true {
            return key
                ? HeadroomLook(fraction: 0, tone: .destructive, stamp: "key revoked", accessibility: "\(shortName): key revoked")
                : HeadroomLook(fraction: 0, tone: .destructive, stamp: "sign in again", accessibility: "\(shortName): signed out, sign in again")
        }
        if key {
            return HeadroomLook(fraction: 0, tone: .none, stamp: "pay as you go", accessibility: "\(shortName): pay as you go", bar: false)
        }
        let labels = tiers(provider: provider, model: model)
        // A Codex model's availability (`<key>:gate`) is a fact routing reads, never a share to draw.
        let windows = (report?.windows ?? []).filter { window in
            (window.resetsAt.map { $0 > now } ?? true) && labels.map { $0.contains(window.label) } ?? true
                && CodexBuckets.bucket(window.label)?.span != CodexBuckets.gate
        }
        guard let tightest = windows.max(by: { $0.usedPercent < $1.usedPercent }) else {
            return HeadroomLook(fraction: 0, tone: .none, stamp: "no usage yet", accessibility: "\(shortName): no usage yet")
        }
        let least = min(1, max(0, (100 - tightest.usedPercent) / 100))
        let tone: Tone = least >= warningBelow ? .success : least >= destructiveBelow ? .warning : .destructive
        let percent = Int((least * 100).rounded())
        let stamp = tightest.resetsAt.map { "in \(Self.until($0, now: now))" }
        let spoken = tightest.resetsAt.map { "\(shortName): \(percent) percent left, refills in \(Self.spoken($0, now: now))" }
            ?? "\(shortName): \(percent) percent left"
        return HeadroomLook(fraction: least, tone: tone, stamp: stamp, accessibility: spoken)
    }

    /// The window labels a model spends, in the report's own vocabulary
    /// (aliax-core `tiersFor` and `SCOPED_CAPS`): Claude's five-hour and
    /// Weekly windows plus the Fable cap for a Fable model; Codex's 5h and
    /// week plus the model's own bucket (`gpt-6-3-astra:week`, CodexBuckets),
    /// which never moves another model's bar; none for Meta, whose keys are pay as you go. nil for a provider
    /// with its own logins (Muse Code, Antigravity): every window it reports.
    public static func tiers(provider: PickedProvider, model: String?) -> [String]? {
        switch provider.routed {
        case .meta?:
            return []
        case .codex?:
            return ["5h", "week"] + (model.map(CodexBuckets.scopedLabels) ?? [])
        case .claude?:
            let fable = model?.range(of: "fable", options: .caseInsensitive) != nil
            return fable ? ["5h", "Weekly", "Fable"] : ["5h", "Weekly"]
        case nil:
            return nil
        }
    }

    /// The desktop's `untilLabel`: "under a minute", "12m", "2h 14m", "3d 4h".
    public static func until(_ at: Int, now: Int) -> String {
        let (days, hours, minutes, short) = parts(at, now: now)
        if short { return "under a minute" }
        if days > 0 { return hours > 0 ? "\(days)d \(hours)h" : "\(days)d" }
        if hours > 0 { return minutes > 0 ? "\(hours)h \(minutes)m" : "\(hours)h" }
        return "\(minutes)m"
    }

    /// `until` in words for VoiceOver: "2 hours 14 minutes".
    public static func spoken(_ at: Int, now: Int) -> String {
        let (days, hours, minutes, short) = parts(at, now: now)
        if short { return "under a minute" }
        func unit(_ n: Int, _ word: String) -> String { "\(n) \(word)\(n == 1 ? "" : "s")" }
        if days > 0 { return hours > 0 ? "\(unit(days, "day")) \(unit(hours, "hour"))" : unit(days, "day") }
        if hours > 0 { return minutes > 0 ? "\(unit(hours, "hour")) \(unit(minutes, "minute"))" : unit(hours, "hour") }
        return unit(minutes, "minute")
    }

    private static func parts(_ at: Int, now: Int) -> (days: Int, hours: Int, minutes: Int, short: Bool) {
        let ms = at - now
        let minute = 60_000
        let hour = 60 * minute
        let day = 24 * hour
        guard ms >= minute else { return (0, 0, 0, true) }
        return (ms / day, (ms % day) / hour, (ms % hour) / minute, false)
    }
}

/// One row of the menu at one scope.
public struct AccountRowModel: Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable {
        /// "Best account for the model", "Follows the workspace: work", "Follows the project: work".
        case automatic(detail: String)
        case account(name: String, shortName: String, color: String?, look: HeadroomLook)
        /// Named by the pin or the route, not in the snapshot.
        case gone(name: String)
    }

    public let kind: Kind
    public let checked: Bool

    public init(kind: Kind, checked: Bool) {
        self.kind = kind
        self.checked = checked
    }

    /// "auto", or the name.
    public var id: String {
        switch kind {
        case .automatic: "auto"
        case .account(let name, _, _, _): name
        case .gone(let name): name
        }
    }

    /// The account this row would pin; nil for Automatic.
    public var name: String? {
        switch kind {
        case .automatic: nil
        case .account(let name, _, _, _): name
        case .gone(let name): name
        }
    }
}

public enum AccountMenuModel {
    /// The rows for a scope: Automatic first, then the profiles in the
    /// snapshot's order, then one gone row when the checked name is not a
    /// profile. `checked` at .thread is the route's reading (`scope.shown`);
    /// at .project the project's pin for the provider (Automatic when none);
    /// at .workspace the workspace's pin. At .thread Automatic is never
    /// pressed (Route automatically is, or a held thread's account rows are:
    /// `picksAccount`), so it shows only when it is the checked row:
    /// otherwise it says again where the account comes from, under the
    /// sheet's own "From project" line.
    public static func rows(scope: AccountScope, kind: AccountScopeKind, session: SessionMeta, project: ProjectMeta?, workspace: WorkspaceMeta?, accounts: ProviderAccounts?, now: Int) -> [AccountRowModel] {
        let provider = scope.provider
        let projectPin = project?.accountPins?[provider.rawValue]
        let workspacePin = workspace?.accountPins?[provider.rawValue]
        let checked: String?
        let follows: (level: AccountScopeKind, name: String)?
        switch kind {
        case .thread:
            checked = scope.shown
            follows = scope.inherited.map { ($0.level, $0.name) }
        case .project:
            checked = projectPin
            follows = workspacePin.map { (.workspace, $0) }
        case .workspace:
            checked = workspacePin
            follows = nil
        }
        let detail = follows.map { "Follows the \($0.level.rawValue): \(AccountName.short($0.name, in: accounts))" }
            ?? "Best account for the model"
        var rows: [AccountRowModel] = kind == .thread && checked != nil ? [] : [AccountRowModel(kind: .automatic(detail: detail), checked: checked == nil)]
        for profile in accounts?.profiles ?? [] {
            let look = accounts.map { HeadroomLook.of(profile: profile.name, model: session.model, provider: provider, accounts: $0, now: now) }
                ?? HeadroomLook(fraction: 0, tone: .none, stamp: nil, accessibility: AccountName.short(profile))
            rows.append(AccountRowModel(kind: .account(name: profile.name, shortName: AccountName.short(profile), color: profile.color, look: look), checked: profile.name == checked))
        }
        if let checked, !(accounts?.profiles.contains { $0.name == checked } ?? false) {
            // Before the snapshot lands the name is shown as a row with an empty
            // bar; once it has, a name the host does not know is gone.
            let kind: AccountRowModel.Kind = accounts == nil
                ? .account(name: checked, shortName: AccountName.short(raw: checked), color: nil, look: HeadroomLook(fraction: 0, tone: .none, stamp: nil, accessibility: AccountName.short(raw: checked)))
                : .gone(name: checked)
            rows.append(AccountRowModel(kind: kind, checked: true))
        }
        return rows
    }

    /// Whether the rows at `kind` are his pick for this one thread: a held
    /// provider's, on This thread, under no pin (a pinned thread never leaves
    /// its pin, so its rows only read). `session.reroute` with the row's name
    /// moves it from its next start.
    public static func picksAccount(scope: AccountScope, kind: AccountScopeKind) -> Bool {
        kind == .thread && scope.provider.held && scope.inherited == nil
    }

    /// Route automatically under This thread: only where the host routes by
    /// itself. A held provider's thread stays where it is on a bare reroute.
    public static func offersRoute(scope: AccountScope, kind: AccountScopeKind) -> Bool {
        kind == .thread && scope.current != nil && !scope.provider.held
    }

    /// The scopes a thread has: .project with a project, .workspace with a
    /// workspace, both only for a provider the host's pins name.
    public static func scopes(session: SessionMeta, project: ProjectMeta?, workspace: WorkspaceMeta?, provider: PickedProvider) -> [AccountScopeKind] {
        var scopes: [AccountScopeKind] = [.thread]
        guard provider.pinnable else { return scopes }
        if session.projectId != nil, project != nil { scopes.append(.project) }
        if workspace != nil { scopes.append(.workspace) }
        return scopes
    }

    /// The pins to send when `name` (nil = Automatic) is chosen for `provider`:
    /// the current pins with that key set or removed.
    public static func pins(after current: AccountPins?, provider: PickedProvider, name: String?) -> AccountPins {
        var pins = current ?? [:]
        pins[provider.rawValue] = name
        return pins
    }
}

/// Why a pin cannot be changed right now, or nil.
public enum PinBlock: Sendable, Hashable {
    /// The key is below admin: "This key can't change pins".
    case needsAdmin
    /// The socket's block, its text.
    case host(ActionBlock)

    public func text(now: Double) -> String {
        switch self {
        case .needsAdmin: "This key can't change pins"
        case .host(let block): block.text(now: now)
        }
    }
}

/// One host's accounts snapshot as the phone holds it: the last
/// `accounts.list` answer or `accounts` push.
@MainActor @Observable
public final class HostAccounts {
    public private(set) var snapshot: AccountsSnapshot?
    /// Clock ms of the last snapshot.
    public private(set) var receivedAt: Int?
    public private(set) var isLoading = false

    /// Nothing for this long means a new socket session may have missed a push.
    public static let staleAfterMs = 30_000

    public init() {}

    public func apply(_ snapshot: AccountsSnapshot, now: Int) {
        self.snapshot = snapshot
        receivedAt = now
    }

    func beginLoad() { isLoading = true }
    func endLoad() { isLoading = false }

    /// Stale when nothing has landed for 30 s.
    public func isStale(now: Int) -> Bool {
        guard let receivedAt else { return true }
        return now - receivedAt > Self.staleAfterMs
    }
}

extension EnvironmentClient {
    /// The thread's account scope on this host, read with its catalog and accounts snapshot.
    public func accountScope(_ session: SessionMeta) -> AccountScope? {
        AccountScope.of(session, projects: projects, workspaces: workspaces, catalog: catalog, accounts: accounts.snapshot)
    }

    /// The scope's accounts a thread on this host may spend; nil before the snapshot lands.
    public func providerAccounts(_ scope: AccountScope) -> ProviderAccounts? {
        accounts.snapshot.map { scope.provider.accounts(in: $0, host: environment.id) }
    }

    /// `accounts.list` once, unless a fresh snapshot is held; a refused or
    /// failed call leaves the old one.
    public func loadAccounts(force: Bool = false) async {
        let now = Int(Date().timeIntervalSince1970 * 1000)
        guard force || accounts.isStale(now: now), !accounts.isLoading else { return }
        accounts.beginLoad()
        defer { accounts.endLoad() }
        guard let snapshot = try? await request(Methods.AccountsList.self, NoParams()) else { return }
        accounts.apply(snapshot, now: Int(Date().timeIntervalSince1970 * 1000))
    }

    /// nil when the key may pin and the socket is up.
    public var pinBlock: PinBlock? {
        guard environment.allows(.admin) else { return .needsAdmin }
        return operateBlock.map(PinBlock.host)
    }

    /// Pin `name` (nil = Automatic) for `provider` on the project: the project's
    /// current pins with that key set or removed. The `projects` push then
    /// carries the pin and the rows follow.
    public func setProjectAccount(_ projectId: String, provider: PickedProvider, name: String?) async throws {
        let current = projects.first { $0.id == projectId }?.accountPins
        let pins = AccountMenuModel.pins(after: current, provider: provider, name: name)
        try await pin {
            try await self.request(Methods.ProjectSetAccounts.self, .init(projectId: projectId, pins: AccountPinsWire.encode(pins, as: Methods.ProjectSetAccounts.Params.Pins.self) ?? .init()))
        }
    }

    public func setWorkspaceAccount(_ workspaceId: String, provider: PickedProvider, name: String?) async throws {
        let current = workspaces.first { $0.id == workspaceId }?.accountPins
        let pins = AccountMenuModel.pins(after: current, provider: provider, name: name)
        try await pin {
            try await self.request(Methods.WorkspaceSetAccounts.self, .init(workspaceId: workspaceId, pins: AccountPinsWire.encode(pins, as: Methods.WorkspaceSetAccounts.Params.Pins.self) ?? .init()))
        }
    }

    /// `session.reroute`: the host picks the thread's account fresh, or with
    /// `account` takes his pick (a held provider's alone, from its next
    /// start); true when it moved.
    public func rerouteAccount(_ sessionId: String, account: String? = nil) async throws -> Bool {
        if let block = operateBlock { throw ActionError.blocked(block) }
        do {
            return try await request(Methods.SessionReroute.self, .init(sessionId: sessionId, account: account)).moved
        } catch {
            throw ActionError.wrap(error)
        }
    }

    /// The gate every pin runs: the key's standing first, then the socket;
    /// a `forbidden` answer reads as the pin block, not the composer's.
    private func pin(_ body: () async throws -> Void) async throws {
        switch pinBlock {
        case .needsAdmin?: throw ActionError.refused(message: PinBlock.needsAdmin.text(now: 0), forbidden: true)
        case .host(let block)?: throw ActionError.blocked(block)
        case nil: break
        }
        do {
            try await body()
        } catch {
            let wrapped = ActionError.wrap(error)
            if case .refused(_, true) = wrapped { throw ActionError.refused(message: PinBlock.needsAdmin.text(now: 0), forbidden: true) }
            throw wrapped
        }
    }
}
