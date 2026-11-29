import Foundation

// The fold's edit rows as `ThreadChanges.Edit`: the board's own readings of a call (`Board.editPath`,
// `Board.stat`), so the panel's Changes and the board count an edit alike. Kept apart from the rule so the rule
// builds and is tested with Foundation alone.

extension ThreadChanges {
    /// Every edit call among the items, in transcript order. One walk of the items; nothing else is read.
    public static func edits(in items: [ThreadEntry]) -> [Edit] {
        var out: [Edit] = []
        for entry in items {
            guard case .tool(let tool) = entry.item, let path = Board.editPath(tool) else { continue }
            let stat = Board.stat(tool)
            out.append(Edit(path: path, additions: stat.adds, deletions: stat.dels, seq: tool.seq, failed: tool.status == .failed))
        }
        return out
    }

    /// The files the fold's thread changed, at a turn's end or when Changes is shown; never per streamed row.
    public static func files(in fold: ThreadFold, root: String? = nil) -> [File] {
        files(edits(in: fold.items), root: root)
    }
}
