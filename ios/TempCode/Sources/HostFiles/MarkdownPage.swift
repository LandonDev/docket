import SwiftUI
import TempCodeClient

/// A markdown file or a filed report as its document. Its links open as a reply's do: a file beside it is read from the
/// folder it lies in.
struct MarkdownPage: View {
    let text: String
    let client: EnvironmentClient
    /// Where its short links start; nil where it lies in no folder of its own.
    let folder: String?

    var body: some View {
        ScrollView {
            MarkdownView(seq: 0, text: text)
                .textSelection(.enabled)
                .padding(.horizontal, Layout.textEdge)
                .padding(.top, 12)
                .padding(.bottom, 32)
                .frame(maxWidth: ReadingMeasure.documentCap, alignment: .leading)
                .frame(maxWidth: .infinity)
        }
        .environment(\.markdownScope, MarkdownScope(environmentId: client.environment.id, sessionId: "file:\(folder ?? "")"))
        .opensLinks(client: client, cwd: folder)
        .accessibilityIdentifier("markdown-page")
    }
}
