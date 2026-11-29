import SwiftUI
import TempCodeClient
import TempCodeContract

// shim: goes at the Hold. The old placeholder, kept so callers in other pieces' files
// (MediaImage, DiffScreen) compile until they draw `Bones.block(height:)` themselves;
// it draws the kit's bone.
struct Shimmer: View {
    let height: CGFloat

    var body: some View {
        Bones.block(height: height)
    }
}

extension ToolItem {
    var chipKind: ActivityKind { Board.actKind(self) }

    /// What a plan-tool call did, in one quiet line.
    var planLine: String {
        switch name {
        case "TodoWrite", "update_plan":
            if let count = BoardState.todos(from: name, input: input)?.count { return "Updated the task list (\(count) \(count == 1 ? "task" : "tasks"))" }
            return "Updated the task list"
        case "TaskCreate":
            if let subject = input?["subject"]?.stringValue, !subject.isEmpty { return "New task: \(subject)" }
            return "New task"
        case "TaskUpdate":
            let id = input?["taskId"]?.stringValue ?? input?["taskId"]?.intValue.map(String.init) ?? ""
            let status = (input?["status"]?.stringValue ?? "").replacingOccurrences(of: "_", with: " ")
            return "Task \(id.isEmpty ? "" : "#\(id) ")\(status)".trimmingCharacters(in: .whitespaces)
        default:
            return "Read the task list"
        }
    }

    /// The desktop's activity icons (`ActivityPhaseIcon`).
    var chipGlyph: Icon {
        switch chipKind {
        case .edit: .pencilLine
        case .read: .docText
        case .search: .magnifyingglass
        case .command: .terminal
        case .subagent: .person2
        case .web: .globe
        case .tool: display?.app != nil ? .puzzlepieceExtension : .wrench
        }
    }

    /// The verb: what the tool did, in a word (the board's rows).
    var chipVerb: String { phrase.verb }

    /// The target: a file, a pattern, a query (the board's rows).
    var chipTarget: String? { phrase.target }
}
