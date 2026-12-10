import Foundation
import TempCodeContract

/// A computer's one state, as the desktop folds it (src/shared/hostState.ts `hostState`; docs/DESIGN.md "A
/// computer's state"): this phone's own link to it joined with the box's presence of a relayed one. Every surface
/// that names a computer's state reads `HostState` and its `words`, and nothing else.
public enum HostLink: Sendable, Hashable {
    case online
    /// `first`: no link has opened yet; else it dropped and is tried again. `retryAt` is clock ms of the next try.
    case trying(first: Bool, retryAt: Double?)
    /// `since` is the box's clock (ms) when its link went down, where the box said it.
    case offline(since: Double?, why: OfflineWhy?)
    case asleep
    case locked
    /// It no longer lets this phone in (its key was refused).
    case refused

    public enum OfflineWhy: Sendable, Hashable {
        /// The address answers as another machine than the one paired.
        case wrongHost
        /// The contract differs: one side needs an update (the phone's own case; the desktop has none).
        case needsUpdate(hostNewer: Bool)
    }

    /// Whether a thread started or moved there would run now: the desktop's `takesWork`.
    public var takesWork: Bool { self == .online || self == .locked }
}

public struct HostState: Sendable, Hashable {
    public var name: String
    public var platform: String?
    public var link: HostLink

    public init(name: String, platform: String? = nil, link: HostLink) {
        self.name = name
        self.platform = platform
        self.link = link
    }

    /// The fold, in the desktop's order (`linkOf`): a refused key, a halt, the box's word that it is gone or asleep,
    /// a link being tried, a link down, a locked screen, else online. A lane that is being tried holds a presence
    /// from before the drop (the carrier's own link may be the one down), so only an open or held lane reads it.
    public init(name: String, status: EnvironmentStatus, presence: HostPresence? = nil, platform: String? = nil) {
        self.name = name
        let said = presence?.platform
        self.platform = platform ?? (said == nil || said == "unknown" ? nil : said)
        let trying: Bool
        switch status.transport {
        case .connecting, .reconnecting, .suspended: trying = true
        case .open, .offline, .unauthorized: trying = false
        }
        let presence = trying ? nil : presence
        if status.transport == .unauthorized { link = .refused; return }
        switch status.halt {
        case .identityChanged?: link = .offline(since: nil, why: .wrongHost); return
        case .contractMismatch(let app, let host)?: link = .offline(since: nil, why: .needsUpdate(hostNewer: host > app)); return
        case nil: break
        }
        if let presence, presence.link.rawValue == "down" { link = .offline(since: Double(presence.since), why: nil); return }
        if let presence, presence.power.rawValue == "asleep" { link = .asleep; return }
        switch status.transport {
        case .connecting: link = .trying(first: status.attempts == 0, retryAt: status.nextRetryAt); return
        case .reconnecting, .suspended: link = .trying(first: false, retryAt: status.nextRetryAt); return
        case .offline: link = .offline(since: nil, why: nil); return
        case .open, .unauthorized: break
        }
        link = presence?.screen.rawValue == "locked" ? .locked : .online
    }

    /// The one set of words (the desktop's `hostWords`). `now` adds the retry countdown to a trying sentence;
    /// without it the words hold still. `time` says an instant ("9:14 AM", `RelayWords.since`) and lets the detail
    /// say since when; without it there is none.
    public func words(now: Date? = nil, time: ((Double) -> String)? = nil) -> HostWords {
        let start = nameAtStart(name)
        let inLine = nameInLine(name)
        switch link {
        case .online:
            return HostWords(word: nil, sentence: "Online", detail: nil, tone: .quiet)
        case .trying(let first, let retryAt):
            if first { return HostWords(word: "Connecting…", sentence: "Connecting to \(inLine)…", detail: nil, tone: .amber) }
            let wait = now.flatMap { now in retryAt.map { max(0, Int(($0 / 1000 - now.timeIntervalSince1970).rounded(.up))) } } ?? 0
            let sentence = wait > 0 ? "Reconnecting to \(inLine) in \(wait) s" : "Reconnecting to \(inLine)…"
            return HostWords(word: "Reconnecting…", sentence: sentence, detail: nil, tone: .amber)
        case .offline(let since, let why):
            switch why {
            case .wrongHost?:
                return HostWords(word: "Offline", sentence: "\(start) is not the host \(ThisDevice.thisPhone) paired with", detail: nil, tone: .faint)
            case .needsUpdate(let hostNewer)?:
                return HostWords(word: "Needs an update", sentence: hostNewer ? "\(start) is newer than this app" : "\(start) is older than this app", detail: nil, tone: .amber)
            case nil:
                let detail = since.flatMap { at in time.map { "Offline since \($0(at))" } }
                return HostWords(word: "Offline", sentence: "\(start) is offline", detail: detail, tone: .faint)
            }
        case .asleep:
            return HostWords(word: "Asleep", sentence: "\(start) is asleep", detail: nil, tone: .faint)
        case .locked:
            return HostWords(word: "Locked", sentence: "\(start) is locked", detail: nil, tone: .quiet)
        case .refused:
            return HostWords(word: "Signed out", sentence: "\(start) no longer lets \(ThisDevice.thisPhone) in", detail: nil, tone: .red)
        }
    }

    /// What a line under its name says (Home's host card, the desktop's `linkFact`): the word, or the sentence where
    /// the word alone would hide why (another machine at its address, a version this app cannot speak).
    public func fact(now: Date? = nil) -> String {
        let said = words(now: now)
        if case .offline(_, _?) = link { return said.sentence }
        return said.shown
    }

    /// Whether it ticks: a trying sentence with a retry time counts down each second.
    public var ticks: Bool {
        if case .trying(false, let retryAt?) = link { return retryAt > 0 }
        return false
    }

    /// Its name reads muted in a row: it cannot take work now.
    public var isQuiet: Bool { !link.takesWork }
}

/// A computer's state said in words: `word` beside its name (nil where a quiet dot says it), `sentence` that names
/// it, `detail` with its time where known, and the dot's `tone`.
public struct HostWords: Sendable, Hashable {
    public let word: String?
    public let sentence: String
    public let detail: String?
    public let tone: HostTone

    /// The word where one must stand (a row's second line, VoiceOver): "Online" for the quiet dot.
    public var shown: String { word ?? "Online" }
}

/// One dot rule everywhere (the desktop's `HostTone`): quiet grey online or locked, faint offline or asleep, amber
/// while trying or when it needs him, red refused. The app gives each its colour (Hosts/HostDot.swift).
public enum HostTone: Sendable, Hashable {
    case quiet, faint, amber, red
}

/// Several computers that cannot take work, as one sentence (the desktop's `awaySentence`): the plain offline ones
/// share one "is offline" or "are offline", any other state says its own sentence, joined with "and". Nil for none.
public func awaySentence(_ hosts: [HostState]) -> String? {
    let plain = hosts.filter { if case .offline(_, nil) = $0.link { true } else { false } }.map(\.name)
    let others = hosts.filter { host in
        if case .offline(_, nil) = host.link { return false }
        return !host.link.takesWork
    }.map { $0.words().sentence }
    let parts = (plain.isEmpty ? [] : ["\(andList(plain)) \(plain.count == 1 ? "is" : "are") offline"]) + others
    guard !parts.isEmpty else { return nil }
    return andList(parts.enumerated().map { $0.offset == 0 ? nameAtStart($0.element) : nameInLine($0.element) })
}

private func andList(_ items: [String]) -> String {
    items.count < 2 ? (items.first ?? "") : items.dropLast().joined(separator: ", ") + " and " + items[items.count - 1]
}
