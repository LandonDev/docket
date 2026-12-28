import SafariServices
import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

extension EnvironmentValues {
    /// Opens a file of the thread in view, on the computer it is on; nil where no thread is.
    @Entry var openHostFile: (@MainActor (LinkedFile) -> Void)?
    /// Closes the cover this page is the first of; nil on a page with a Back of its own.
    @Entry var closeCover: (@MainActor () -> Void)?
}

extension View {
    /// Every link of a thread's words opens its thing in one tap (docs/agents/ios-client.md "Files anywhere"): a web
    /// address in Safari over the app, a thread as that thread, a file or a folder in the reader.
    func opensLinks(client: EnvironmentClient, sessionId: String) -> some View {
        modifier(LinkOpening(client: client) { client.currentSession(sessionId)?.cwd })
    }

    /// The same for a file's own words, whose short links start at its folder.
    func opensLinks(client: EnvironmentClient, cwd: String?) -> some View {
        modifier(LinkOpening(client: client) { cwd })
    }
}

extension View {
    /// A page's title, after the cover's Close where the page is a cover's first: the bar reads as a pushed page's does.
    func coverTitle(_ title: String) -> some View { modifier(CoverTitle(title: title)) }
}

private struct CoverTitle: ViewModifier {
    let title: String
    @Environment(\.closeCover) private var close

    func body(content: Content) -> some View {
        content
            .toolbar {
                if let close {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Close", icon: .xmark) { close() }
                            .labelStyle(.iconOnly)
                            .accessibilityIdentifier("cover-close")
                    }
                }
            }
            .tcTitle(title)
    }
}

private struct LinkOpening: ViewModifier {
    let client: EnvironmentClient
    /// Read at the press: a thread's folder can move while its words are on screen.
    let cwd: @MainActor () -> String?
    @Environment(AppModel.self) private var app

    func body(content: Content) -> some View {
        content
            .environment(\.openURL, OpenURLAction { url in follow(url) })
            .environment(\.openHostFile) { open($0) }
            #if DEBUG
            .task {
                guard let link = TestHooks.link, TestHooks.once("link") else { return }
                try? await Task.sleep(for: .seconds(3))
                _ = follow(link)
            }
            #endif
    }

    private func follow(_ url: URL) -> OpenURLAction.Result {
        switch LinkTarget(url, cwd: cwd()) {
        case .web(let page): AppCover.present(SFSafariViewController.docket(page))
        case .system: return .systemAction
        case .thread(let id): open(thread: id)
        case .file(let file): open(file)
        case .nothing: break
        }
        return .handled
    }

    private func open(thread id: String) {
        // Several of his computers may be up: the one that holds the thread opens it.
        guard let home = ([client] + app.registry.ordered).first(where: { $0.currentSession(id) != nil }) else {
            return FleetToastCenter.shared.post(message: "That thread is not on a computer that is on")
        }
        AppCover.dismissAll {
            app.router.pending = .thread(environmentId: home.environment.id, sessionId: id, seq: nil)
        }
    }

    private func open(_ file: LinkedFile) {
        AppCover.present(HostFileCover(place: HostFilePlace(threadHost: client.environment.id, cwd: cwd()), file: file).environment(app).environment(app.router))
    }
}

/// A page over whatever is in front: a thread, a sheet over it, a sheet over that. A link can sit on any of them, and a
/// SwiftUI cover shows only from the view that holds no other.
@MainActor
enum AppCover {
    private static var root: UIViewController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        return (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController
    }

    /// A presentation starts its own styles, so the page takes the root look again.
    static func present(_ page: some View) {
        let host = UIHostingController(rootView: page.rootLook())
        host.modalPresentationStyle = DeskDevice.pad ? .pageSheet : .fullScreen
        present(host)
    }

    static func present(_ page: UIViewController) {
        guard var front = root else { return }
        while let next = front.presentedViewController, !next.isBeingDismissed { front = next }
        front.present(page, animated: true)
    }

    /// Everything over the shell goes, then `then` runs: a thread opened from a sheet is seen.
    static func dismissAll(_ then: @escaping @MainActor () -> Void) {
        guard let root, root.presentedViewController != nil else { return then() }
        root.dismiss(animated: true) { then() }
    }
}

extension Attachment {
    /// A picture, a clip or a PDF stands in the row; any other attachment is its name.
    var drawsInPlace: Bool { isImage || (kind == .file && MediaImage.draws(FileKind(path: path))) }
}

extension View {
    /// An attachment's name opens it: a file in the reader, a thread as that thread.
    func opensAttachment(_ attachment: Attachment) -> some View { modifier(AttachmentOpening(attachment: attachment)) }
}

private struct AttachmentOpening: ViewModifier {
    let attachment: Attachment
    @Environment(\.openHostFile) private var openFile
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        Button {
            if attachment.kind == .thread {
                if let url = attachment.sessionId.flatMap({ URL(string: "#thread:\($0)") }) { openURL(url) }
            } else {
                openFile?(LinkedFile(path: attachment.path))
            }
        } label: { content }
            .buttonStyle(.pressableStatic)
            .disabled(openFile == nil)
    }
}
