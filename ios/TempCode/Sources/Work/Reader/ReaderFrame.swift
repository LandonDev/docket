import SwiftUI
import TempCodeClient
import TempCodeContract

/// A sheet an open file presents: its comments, the changes that wait, or a new comment on picked words.
enum ReaderSheet: Identifiable, Hashable {
    case comments
    case review
    case comment(quote: String)

    var id: String {
        switch self {
        case .comments: "comments"
        case .review: "review"
        case .comment(let quote): "comment:\(quote)"
        }
    }
}

/// What a file's page adds around the kind's own view, wherever the file shows (the reader page, a
/// thread's Item segment): the review row while an agent's changes wait, the sheets for comments and
/// review, and Comment in the hosted editor's edit menu. The row only counts and opens Review Changes:
/// the page draws none of a document's or a sheet's changes, so he decides them where he can read them. The host owns `file` and `sheet`, since its More
/// reads the one and sets the other.
struct ReaderFrame<Content: View>: View {
    let client: EnvironmentClient
    let item: CanvasItem
    let commands: ReaderCommands
    @Binding var file: ReaderFile?
    @Binding var sheet: ReaderSheet?
    /// The bars are hidden (a tap on the page): the review row goes with them.
    var immersive = false
    @ViewBuilder let content: Content
    @Environment(\.shellFrame) private var shellFrame
    /// A comment being written beside the document, held for the reader's life: the desk's column and the sheet a
    /// shrunk window opens from More share it, so a resize loses neither the words nor the thread they answer.
    /// An iPad's alone (`DeskDevice.pad`, fixed for the launch): a phone's and the Duo's sheet and page keep their own.
    @State private var commentDraft: CommentDraft? = DeskDevice.pad ? CommentDraft() : nil

    private var canWrite: Bool { client.work.may(.docsThread) }
    /// The item as the host last pushed it: a file renamed or moved there takes its comments and changes from the new
    /// path; nil once the host's list no longer holds it, when the page keeps no comments or changes at all.
    private var live: CanvasItem? { ReaderFile.live(item, in: client.work.canvas.items[item.sessionId]) }
    /// The file's parts, only once they are this item's at its present path: on a switch of items, or a move on the
    /// host, the last one's stand for a frame, and its row and its Comment must not show over the new one.
    private var own: ReaderFile? {
        guard let live, let file, ReaderFile.Identity(file.item) == ReaderFile.Identity(live) else { return nil }
        return file
    }

    var body: some View {
        VStack(spacing: 0) {
            if let review = own?.review, (own?.waiting ?? 0) > 0, !immersive {
                // The deck's row with no buttons: how many wait, and a tap lists them.
                DeckReviewRow(words: review.words, decides: false, open: { sheet = .review }) { _ in }
                    #if DEBUG
                    .padRowFoot("review.bottom") // Frame's probe: a row of chrome under the bar
                    #endif
                Hairline()
            }
            // A document with comments: beside them on the open Duo, above them on a table, in the companion's column
            // in the desk. The document keeps its place in the tree either way, so a fold, a turn or the column never
            // loads the hosted page again.
            ReaderBeside(enabled: own?.comments != nil, immersive: immersive) {
                content
            } with: {
                // The desk's column shares the reader's draft; the Duo's page keeps its own, as it always did.
                if let comments = own?.comments { CommentsSheet(comments: comments, canWrite: canWrite, page: true, draft: DeskDevice.pad && shellFrame.isDesk ? commentDraft : nil) }
            }
        }
        .commentDraftResets(commentDraft, sheet: sheet, file: live.map(ReaderFile.Identity.init))
        .task(id: live.map(ReaderFile.Identity.init)) {
            guard let live else { return }
            // A return to the same file keeps its comments and review on screen and reads them again under them: a
            // fresh one started unloaded, so the review row and the comments column went and came back.
            if let file, ReaderFile.Identity(file.item) == ReaderFile.Identity(live) { return await file.load() }
            let opened = ReaderFile(work: client.work, item: live)
            file = opened
            await opened.load()
        }
        // The one place a push reloads a file's comments and changes; the sheets read the same models.
        .onChange(of: own?.rev) { Task { await own?.load() } }
        // Comment joins the edit menu once the host has answered with the document's threads.
        .onChange(of: own?.takesComments == true && canWrite, initial: true) { _, takes in
            commands.comment = takes ? { sheet = .comment(quote: $0) } : nil
        }
        .sheet(item: $sheet) { which in
            switch which {
            case .comments:
                if let comments = own?.comments { CommentsSheet(comments: comments, canWrite: canWrite, draft: commentDraft) }
            case .review:
                if let review = own?.review { ReviewSheet(review: review, canDecide: canWrite) }
            case .comment(let quote):
                if let comments = own?.comments { CommentSheet(comments: comments, quote: quote) }
            }
        }
    }
}

extension View {
    /// The iPad's held comment draft (`ReaderFrame`): off the desk the sheet's words go when it closes, as a fresh
    /// sheet's always did, and a draft is of one file. Nothing is installed without one (a phone, the Duo).
    @ViewBuilder
    fileprivate func commentDraftResets(_ draft: CommentDraft?, sheet: ReaderSheet?, file: ReaderFile.Identity?) -> some View {
        if let draft { modifier(CommentDraftResets(draft: draft, sheet: sheet, file: file)) } else { self }
    }
}

private struct CommentDraftResets: ViewModifier {
    let draft: CommentDraft
    let sheet: ReaderSheet?
    let file: ReaderFile.Identity?
    @Environment(\.shellFrame) private var shellFrame

    func body(content: Content) -> some View {
        content
            .onChange(of: sheet) { was, now in
                if was == .comments, now == nil, !shellFrame.isDesk { draft.clear() }
            }
            .onChange(of: file) { draft.clear() }
    }
}
