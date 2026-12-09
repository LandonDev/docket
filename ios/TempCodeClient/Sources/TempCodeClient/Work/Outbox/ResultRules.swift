import Foundation
import TempCodeContract

/// A Work thread's Results as the desktop's right panel reads them (docs/agents/work-outbox.md "Results";
/// src/renderer/src/work/outbox/results.ts). A batch that ran with no card is one row, its kind's words and one Undo
/// ("Undo all"): its Undo says how many acts the phone drew it with (`shown`), so one that grew since is refused, not
/// undone past what he saw.
public nonisolated enum ResultRules {
    /// What an Undo left as it was ends the row's words after this (`NOT_UNDONE`, shared/work/acts.ts).
    public static let notUndone = ". Not undone: "
    /// The host's refusal of a batch that gained acts since it was drawn (`BATCH_GREW`, work/outbox/results.ts).
    public static let batchGrew = "More was done since you opened this. Look at it again, then undo."

    /// How many acts a batch held as the row was drawn (`ref.batch`); nil for a row that is no batch.
    public static func shown(_ result: WorkResult) -> Int? {
        guard case .object(let ref)? = result.ref, case .array(let batch)? = ref["batch"], !batch.isEmpty else { return nil }
        return batch.count
    }

    private static let movePermissions = [
        "; each moved thing takes its new folder's permissions",
        "; each takes its new folder's permissions",
        "; it takes its new folder's permissions"
    ]

    /// Split the host's file batch words for Results, keeping any names the host could not change or undo. A live
    /// row whose Undo is unconfirmed is split too, so the raw "Not undone" suffix is never drawn for an outcome no
    /// writer has confirmed (Sol R10-S2).
    public static func rowWords(_ result: WorkResult) -> (title: String, destination: String?, note: String?) {
        guard result.kind == "file.act", shown(result) != nil else { return (result.summary, nil, nil) }
        var title = result.summary[...]
        var notes: [String] = []
        let unconfirmed = word(result) == "Undo unconfirmed"
        if result.undoneAt != nil || unconfirmed, let marker = title.range(of: notUndone) {
            notes.append("\(unconfirmed ? "Undo unconfirmed" : "Not undone"): \(title[marker.upperBound...])")
            title = title[..<marker.lowerBound]
        }
        // Each clause the host puts after the counts joins the note, last first, so the destination line never
        // carries one (Opus R11-O2): what was not found where it went, what was not done, what may or may not have
        // moved (Sol R10-S1's clause sits before the others).
        for marker in ["; not found where it went: ", "; not found where they went: ", "; not done: ", "; may or may not have moved: "] {
            if let range = title.range(of: marker) {
                let label = marker.dropFirst(2).dropLast(2)
                notes.insert("\(label.prefix(1).uppercased())\(label.dropFirst()): \(title[range.upperBound...])", at: 0)
                title = title[..<range.lowerBound]
            }
        }
        if let clause = movePermissions.first(where: { title.hasSuffix($0) }) {
            title = title.dropLast(clause.count)
        }

        let note = notes.isEmpty ? nil : notes.joined(separator: "\n")
        // The host's batchOf starts with counts, then a destination if all acts share one.
        let fileCounts = /(?:Moved|Copied|Renamed|Made) [0-9]+ (?:things?|folders?)(?:(?:, | and )(?:moved|copied|renamed|made) [0-9]+ (?:things?|folders?))*/
        if let counts = title.prefixMatch(of: fileCounts) {
            let rest = title[counts.range.upperBound...]
            if rest.hasPrefix(" in "), rest.count > 4 {
                return (String(counts.output), String(rest.dropFirst(4)), note)
            }
        }
        return (String(title), nil, note)
    }

    /// An Undo that left some things as they were: the host says which at the end of the row's words.
    public static func partlyUndone(_ result: WorkResult) -> Bool {
        result.undoneAt != nil && result.summary.contains(notUndone)
    }

    /// What an Undo of the row did, in one word, live rows included, as the desktop reads it
    /// (src/renderer/src/work/outbox/results.ts `undoneWord`): "Undo unconfirmed" while no writer has confirmed
    /// anything and the outcome is unknown (`ref.unresolved`, Sol R10-S2); "Not undone" when the writers confirmed
    /// nothing went back; else "Partly undone"; "Undone" for a clean one. Nil while no Undo has said anything.
    public static func word(_ result: WorkResult) -> String? {
        let ref: [String: JSONValue]? = { if case .object(let o)? = result.ref { return o } else { return nil } }()
        let bools = { (key: String) -> Bool? in if case .bool(let b)? = ref?[key] { return b } else { return nil } }
        let left = bools("notUndone") == true || result.summary.contains(notUndone)
        guard left else { return result.undoneAt != nil ? "Undone" : nil }
        if result.undoneAt == nil, bools("partly") != true { return nil }
        if bools("went") != true, bools("unresolved") == true { return "Undo unconfirmed" }
        return bools("went") == false ? "Not undone" : "Partly undone"
    }

    /// The word an undone row wears in its action's place; nil while it is not undone, so a live row (an unconfirmed
    /// one included) keeps its Undo button. One that left things says "Not undone" when the host says nothing went
    /// back (`ref.went` false), else "Partly undone" (Sol R6-S7).
    public static func undoneWord(_ result: WorkResult) -> String? {
        guard result.undoneAt != nil else { return nil }
        return word(result) ?? "Undone"
    }

    /// A refused Undo said on its row rather than in a toast: the batch grew since he saw it, so he looks again.
    public static func onRow(_ refusal: String) -> String? {
        refusal.contains(batchGrew) ? batchGrew : nil
    }

    /// A row's words split at what its Undo left, as the desktop splits them (results.ts `resultLines`): the row's own
    /// words, then the line under them with the right word — "Undo unconfirmed: …" while no writer confirms anything
    /// (Sol R10-S2), the bare reason once undone (the stamp carries the word there).
    public static func lines(_ result: WorkResult) -> (title: String, line: String?) {
        guard let marker = result.summary.range(of: notUndone) else { return (result.summary, nil) }
        let reason = String(result.summary[marker.upperBound...])
        let title = String(result.summary[..<marker.lowerBound])
        guard let w = word(result), w != "Undone", !reason.isEmpty else { return (title, nil) }
        return (title, result.undoneAt != nil ? reason : "\(w): \(reason)")
    }
}
