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

    /// Split the host's file batch words for Results, keeping any names the host could not change or undo.
    public static func rowWords(_ result: WorkResult) -> (title: String, destination: String?, note: String?) {
        guard result.kind == "file.act", shown(result) != nil else { return (result.summary, nil, nil) }
        var title = result.summary[...]
        var notes: [String] = []
        if result.undoneAt != nil, let marker = title.range(of: notUndone) {
            notes.append("Not undone: \(title[marker.upperBound...])")
            title = title[..<marker.lowerBound]
        }
        if let marker = title.range(of: "; not done: ") {
            notes.insert("Not done: \(title[marker.upperBound...])", at: 0)
            title = title[..<marker.lowerBound]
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

    /// The word an undone row wears in its action's place; nil while it is not undone.
    public static func undoneWord(_ result: WorkResult) -> String? {
        guard result.undoneAt != nil else { return nil }
        return partlyUndone(result) ? "Partly undone" : "Undone"
    }

    /// A refused Undo said on its row rather than in a toast: the batch grew since he saw it, so he looks again.
    public static func onRow(_ refusal: String) -> String? {
        refusal.contains(batchGrew) ? batchGrew : nil
    }
}
