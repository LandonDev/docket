import Foundation
import TempCodeContract

/// What runs on a computer, as its page lists it: one line a thread, heaviest first (the desktop's
/// oneDocket/features/running/model.ts, words from src/shared/runningWords.ts and hostLoad.ts).
public enum RunningList {
    public struct Group: Sendable, Hashable, Identifiable {
        /// The top-level thread.
        public let id: String
        public let title: String
        public let cpu: Double?
        public let memory: Double
        public let things: [RunningThing]
        /// A thing of it that ended badly.
        public let bad: RunningThing?

        /// "Vite dev server and 2 more", or why one ended.
        public func line(now: Double) -> String {
            bad.map { RunningList.ended($0, now: now) } ?? RunningList.lead(things)
        }
    }

    public struct Line: Sendable, Hashable, Identifiable {
        public let name: String
        public let cpu: Double?
        public let memory: Double
        public var id: String { name }
    }

    public static func groups(_ report: RunningReport) -> [Group] {
        let weight: (Double?, Double) -> Double = { cpu, memory in
            max(report.machine.memTotal > 0 ? memory / report.machine.memTotal : 0, report.machine.cores > 0 ? (cpu ?? 0) / report.machine.cores : 0)
        }
        return Dictionary(grouping: report.things, by: \.rootId).map { id, things in
            let running = things.filter { $0.state != .ended }
            return Group(
                id: id, title: (things.first { $0.threadId == id } ?? things[0]).threadTitle, cpu: sum(running.map(\.cpu)),
                memory: running.reduce(0) { $0 + $1.memory }, things: things, bad: things.first { $0.ended?.bad == true }
            )
        }
        .sorted { a, b in
            let (wa, wb) = (weight(a.cpu, a.memory), weight(b.cpu, b.memory))
            return wa == wb ? (a.title, a.id) < (b.title, b.id) : wa > wb
        }
    }

    /// What no thread holds, a line each: services, Docket itself, other programs. Nothing for none.
    public static func rest(_ report: RunningReport) -> [Line] {
        [
            ("Services", report.services?.map { ($0.cpu, $0.memory) } ?? []),
            ("Docket itself", report.docket.map { ($0.cpu, $0.memory) }),
            ("Other programs", report.others.map { ($0.cpu, $0.memory) })
        ].filter { !$0.1.isEmpty }.map { name, parts in Line(name: name, cpu: sum(parts.map(\.0)), memory: parts.reduce(0) { $0 + $1.1 }) }
    }

    /// "1.8 cores, 3.4 GB"; the memory alone while the cores are not measured or none is busy.
    public static func cost(cpu: Double?, memory: Double) -> String {
        guard let cpu, cpu >= 0.05 else { return size(memory) }
        let cores = cpu >= 100 ? String(Int(cpu.rounded())) : String(format: "%.1f", cpu)
        return "\(cores == "1.0" ? "1 core" : "\(cores) cores"), \(size(memory))"
    }

    static func size(_ bytes: Double) -> String {
        let gb = 1_073_741_824.0
        if bytes >= 10 * gb { return "\(Int((bytes / gb).rounded())) GB" }
        if bytes >= gb { return String(format: "%.1f GB", bytes / gb) }
        return "\(Int((bytes / 1_048_576).rounded())) MB"
    }

    static func lead(_ things: [RunningThing]) -> String {
        var names: [String] = []
        for thing in things where thing.state != .ended && thing.kind != .agent && !names.contains(thing.name) { names.append(thing.name) }
        switch names.count {
        case 0: return things.contains { $0.kind == .agent && $0.state != .ended } ? "Agent app alone" : "Nothing running"
        case 1: return names[0]
        case 2: return "\(names[0]), \(names[1])"
        default: return "\(names[0]) and \(names.count - 1) more"
        }
    }

    /// Why a thing ended, else how.
    static func ended(_ thing: RunningThing, now: Double) -> String {
        guard let ended = thing.ended else { return thing.name }
        let why: String? = switch ended.reason?.kind {
        case .portTaken?: ended.reason?.port.map { "port \($0) is taken" } ?? "its port is taken"
        case .outOfMemory?: "out of memory"
        case .diskFull?: "the disk is full"
        case .notFound?: "a command it needs was not found"
        case .signal?: "killed"
        case .lostParent?: "it lost its parent"
        case .memoryCap?: "over the memory cap for one command"
        default: nil
        }
        let minutes = Int(max(0, now - ended.at) / 60_000)
        let ago = minutes < 1 ? "just now" : minutes < 60 ? "\(minutes)m ago" : "\(minutes / 60)h ago"
        return why.map { "\(thing.name) ended \(ago): \($0)" } ?? "\(thing.name) failed \(ago)"
    }

    private static func sum(_ values: [Double?]) -> Double? {
        let known = values.compactMap { $0 }
        return known.isEmpty ? nil : known.reduce(0, +)
    }
}
