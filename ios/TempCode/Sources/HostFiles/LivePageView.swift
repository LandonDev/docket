import SafariServices
import SwiftUI
import TempCodeClient
import WebKit

/// An HTML file as its live page. Its own files come through `LivePageFiles`, from the computer the page is on, which
/// judges every address. The page holds no key and keeps nothing; a page whose computer allows it no web has none, and
/// a link out of it opens in Safari.
struct LivePageView: UIViewRepresentable {
    let client: EnvironmentClient
    let page: LivePage

    static let scheme = "docket-page"

    func makeCoordinator() -> Coordinator { Coordinator(files: LivePageFiles(client: client, page: page)) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.setURLSchemeHandler(context.coordinator.files, forURLScheme: Self.scheme)
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.accessibilityIdentifier = "live-page"
        let first = URLRequest(url: address)
        if page.web {
            view.load(first)
        } else {
            // The wall stands before the first byte of the page is read.
            context.coordinator.opening = Task {
                guard let wall = await Self.wall() else { return }
                view.configuration.userContentController.add(wall)
                view.load(first)
            }
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.opening?.cancel()
        view.stopLoading()
    }

    private var address: URL {
        var parts = URLComponents()
        parts.scheme = Self.scheme
        parts.host = "page"
        parts.path = "/" + page.path
        return parts.url!
    }

    /// Every address but the page's own is refused.
    private static func wall() async -> WKContentRuleList? {
        let rules = #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}},{"trigger":{"url-filter":"^docket-page:"},"action":{"type":"ignore-previous-rules"}},{"trigger":{"url-filter":"^(data|blob|about):"},"action":{"type":"ignore-previous-rules"}}]"#
        return try? await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "docket-page-no-web", encodedContentRuleList: rules)
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let files: LivePageFiles
        var opening: Task<Void, Never>?

        init(files: LivePageFiles) { self.files = files }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url else { return .cancel }
            if [LivePageView.scheme, "about", "blob", "data"].contains(url.scheme) { return .allow }
            // A frame inside the page loads what the page may; the page itself never leaves its own files.
            if action.targetFrame?.isMainFrame == false { return .allow }
            leave(to: url, pressed: action.navigationType == .linkActivated)
            return .cancel
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            guard let url = action.request.url else { return nil }
            if url.scheme == LivePageView.scheme { webView.load(action.request) } else { leave(to: url, pressed: action.navigationType == .linkActivated) }
            return nil
        }

        /// Only his own tap on a link takes him out of the page.
        private func leave(to url: URL, pressed: Bool) {
            guard pressed, ["http", "https"].contains(url.scheme) else { return }
            AppCover.present(SFSafariViewController.docket(url))
        }
    }
}

/// A live page's own files, read by the page's token over the lane of the computer it is on.
@MainActor
final class LivePageFiles: NSObject, WKURLSchemeHandler {
    private let client: EnvironmentClient
    private let page: LivePage
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(client: EnvironmentClient, page: LivePage) {
        self.client = client
        self.page = page
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let key = ObjectIdentifier(task)
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        running[key] = Task {
            let file = await client.livePageFile(page, at: String(url.path(percentEncoded: false).drop { $0 == "/" }))
            // Stopped while it was read: the web view takes no word of a task it dropped.
            guard running.removeValue(forKey: key) != nil else { return }
            let headers = ["Content-Type": file?.mime ?? "text/plain", "Content-Length": String(file?.bytes.count ?? 0), "Cache-Control": "no-store"]
            guard let answer = HTTPURLResponse(url: url, statusCode: file == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: headers) else { return }
            task.didReceive(answer)
            if let file { task.didReceive(file.bytes) }
            task.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }
}

extension SFSafariViewController {
    /// A web address over the app, as `SafariView` shows one.
    static func docket(_ url: URL) -> SFSafariViewController {
        let configuration = SFSafariViewController.Configuration()
        configuration.entersReaderIfAvailable = false
        let controller = SFSafariViewController(url: url, configuration: configuration)
        controller.dismissButtonStyle = .done
        controller.preferredControlTintColor = UIColor(Tint.cyan)
        return controller
    }
}
