import Foundation

/// The files a thread edited, for the panel's Changes (docs/IOS-DESIGN.md "The panel"), from edit rows the
/// transcript already holds: no request, no git. The fold's adapter is `ThreadChanges+Fold.swift`.
///
/// Counts are summed over the thread's edits of a file, as the implementation board's Changes sums a task's
/// edits (`Board.wholeChange`), so the panel and the board say the same numbers for the same edits. A failed
/// edit counts nothing, and a file whose every edit failed is not listed. Bookkeeping under `.temp-code/` is
/// not work to review, as on the board.
///
/// The order is the desktop's Changes, which lists files by path (src/main/server/git.ts sorts by
/// `localeCompare`), not by first edit: the board walks a task's edits in time, but the panel stands for the
/// desktop's section. A path is compared lowercased first, so `b.swift` sits after `A.swift`.
///
/// Cost: one pass over the edits with a dictionary by path, then a sort of the distinct files alone (k log k
/// for k files, never the transcript). Cheap at a turn's end on a long thread; never call it per streamed row.
public enum ThreadChanges {
    /// One edit row, in transcript order.
    public struct Edit: Sendable, Hashable {
        public var path: String
        public var additions: Int
        public var deletions: Int
        /// The row's seq: what a tap on the file opens.
        public var seq: Int
        /// The call failed: it changed nothing.
        public var failed: Bool

        public init(path: String, additions: Int, deletions: Int, seq: Int, failed: Bool = false) {
            self.path = path
            self.additions = additions
            self.deletions = deletions
            self.seq = seq
            self.failed = failed
        }
    }

    /// One file the thread changed.
    public struct File: Sendable, Hashable, Identifiable {
        /// The path as one spelling (`./a.swift` and `a.swift` are one file), relative to the root when under it.
        public var path: String
        /// The last part of the path: the row's title.
        public var name: String
        /// The folder it sits in, shown small; empty at the top.
        public var folder: String
        public var additions: Int
        public var deletions: Int
        /// The newest edit's seq.
        public var seq: Int

        public var id: String { path }

        public init(path: String, additions: Int, deletions: Int, seq: Int) {
            self.path = path
            let slash = path.lastIndex(of: "/")
            self.name = slash.map { String(path[path.index(after: $0)...]) } ?? path
            self.folder = slash.map { String(path[..<$0]) } ?? ""
            self.additions = additions
            self.deletions = deletions
            self.seq = seq
        }
    }

    /// The files the edits changed, one entry a file. `root`, the thread's folder, makes an absolute path under
    /// it read as the relative one a patch tool writes, so the two spellings are one file.
    public static func files(_ edits: [Edit], root: String? = nil) -> [File] {
        let base = root.map(spelling).map { $0.hasSuffix("/") ? $0 : $0 + "/" }
        var byPath: [String: File] = [:]
        for edit in edits where !edit.failed {
            var path = spelling(edit.path)
            if let base, path.hasPrefix(base), path.count > base.count { path.removeFirst(base.count) }
            guard !path.isEmpty, !path.hasPrefix(".temp-code/"), !path.contains("/.temp-code/") else { continue }
            if var file = byPath[path] {
                file.additions += edit.additions
                file.deletions += edit.deletions
                file.seq = max(file.seq, edit.seq)
                byPath[path] = file
            } else {
                byPath[path] = File(path: path, additions: edit.additions, deletions: edit.deletions, seq: edit.seq)
            }
        }
        return byPath.values.sorted { a, b in
            let la = a.path.lowercased(), lb = b.path.lowercased()
            return la == lb ? a.path < b.path : la < lb
        }
    }

    /// One spelling of a path: no leading `./`, no `/./`, no doubled or trailing slash.
    static func spelling(_ path: String) -> String {
        guard path.contains("./") || path.contains("//") || path.hasSuffix("/") else { return path }
        let absolute = path.hasPrefix("/")
        let parts = path.split(separator: "/", omittingEmptySubsequences: true).filter { $0 != "." }
        return (absolute ? "/" : "") + parts.joined(separator: "/")
    }
}
