import SwiftUI
import TempCodeClient
import UIKit
import WebKit

/// A page an agent published with `html_render`, the desktop's
/// `HtmlRenderRow`: the page itself on the transcript, borderless and as
/// wide as the reply, themed with the desktop's tokens and as tall as
/// the host measured it (then as the page reports itself). It does not take
/// touches: the transcript scrolls over it and a tap pushes the page full
/// screen, where it scrolls, its links open in Safari and Share hands out
/// the file. A bone of the final height holds the place while it loads.
struct HtmlRenderRow: View {
    let render: HtmlRender
    let client: EnvironmentClient
    @Environment(\.colorScheme) private var scheme
    @State private var html: String?
    @State private var problem: HostFileProblem?
    @State private var painted = false
    @State private var width: CGFloat = 0
    @State private var contentHeight: CGFloat?

    init(render: HtmlRender, client: EnvironmentClient) {
        self.render = render
        self.client = client
        _html = State(initialValue: HtmlPages.shared.cached(render, client: client))
    }

    private var height: CGFloat {
        CGFloat(render.frameHeight(width: Double(width > 0 ? width : 360), contentHeight: contentHeight.map(Double.init)))
    }

    var body: some View {
        NavigationLink(value: HtmlRenderRoute(render: render)) {
            if let problem {
                VStack(alignment: .leading, spacing: 2) {
                    Text(render.title).textStep(.title)
                    Text(problem.words).textStep(.meta)
                }
                .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                .contentShape(Rectangle())
            } else {
                ZStack(alignment: .top) {
                    if !painted { Bones.block(height: height) }
                    if let html {
                        PageWebView(html: html, render: render, theme: .phone(scheme), interactive: false, onPainted: {
                            withAnimation(Motion.crossFade) { painted = true }
                        }, onContentHeight: { contentHeight = $0 })
                        .opacity(painted ? 1 : 0)
                        .allowsHitTesting(false)
                    }
                }
                .frame(height: height)
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.pressableStatic)
        .padding(.vertical, 4)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .accessibilityLabel(render.title)
        .accessibilityHint("Opens the page")
        // Asked again when the page's computer is back, so the row fills by itself.
        .task(id: PageAttempt(render: render, open: client.status.transport == .open)) {
            guard html == nil else { return }
            do throws(HostFileProblem) {
                html = try await HtmlPages.shared.load(render, client: client)
                problem = nil
            } catch {
                if !Task.isCancelled { problem = error }
            }
        }
    }
}

/// The page full screen, on the transcript's text edges: it scrolls, its
/// links open in Safari, Share hands out the file the host stored.
struct HtmlRenderScreen: View {
    let render: HtmlRender
    let client: EnvironmentClient
    @Environment(\.colorScheme) private var scheme
    @State private var html: String?
    @State private var problem: HostFileProblem?
    @State private var painted = false
    @State private var link: WebPage?

    init(render: HtmlRender, client: EnvironmentClient) {
        self.render = render
        self.client = client
        _html = State(initialValue: HtmlPages.shared.cached(render, client: client))
    }

    var body: some View {
        ZStack {
            if let html {
                PageWebView(html: html, render: render, theme: .phone(scheme), interactive: true, onPainted: {
                    withAnimation(Motion.crossFade) { painted = true }
                }, onLink: { link = WebPage(url: $0) })
                .opacity(painted ? 1 : 0)
                // A page brings no side padding of its own (the transcript column gives it one).
                .padding(.horizontal, Layout.textEdge)
                .ignoresSafeArea(edges: .bottom)
            }
            if let problem {
                EmptyState("Can’t Open This Page", icon: problem.waitsForLink ? .desktopcomputer : .exclamationmarkTriangle, detail: problem.words) {
                    Button("Try Again") { Task { await load() } }
                        .tcButton(.secondary, size: .small)
                }
            } else if !painted {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Surface.background)
        .navigationTitle(render.title)
        .tcTitle(render.title)
        .toolbar {
            if let file = html.flatMap({ HtmlPages.shared.file(for: render, html: $0) }) {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: file)
                }
            }
        }
        .safariCover($link)
        .task(id: PageAttempt(render: render, open: client.status.transport == .open)) {
            guard html == nil else { return }
            await load()
        }
    }

    private func load() async {
        problem = nil
        do throws(HostFileProblem) {
            html = try await HtmlPages.shared.load(render, client: client)
        } catch {
            if !Task.isCancelled { problem = error }
        }
    }
}

/// Pushed from a page row: the thread screen's destination.
struct HtmlRenderRoute: Hashable, Codable {
    let render: HtmlRender
}

/// A page's read, again for each time its computer's link opens.
private struct PageAttempt: Hashable {
    let render: HtmlRender
    let open: Bool
}

// MARK: - the pages

/// Every page fetched this launch, by host and page: the row and the full
/// screen read one copy, and a page scrolled back into view paints at once.
/// Read from the computer the page is on (`EnvironmentClient.page`).
@MainActor
final class HtmlPages {
    static let shared = HtmlPages()
    private let cache = NSCache<NSString, NSString>()
    private var files: [String: URL] = [:]

    private init() {
        cache.countLimit = 40
        cache.totalCostLimit = 16 * 1024 * 1024
    }

    private func key(_ render: HtmlRender, _ client: EnvironmentClient) -> String {
        "\(client.environment.id)/\(render.sessionId)/\(render.pageId)"
    }

    func cached(_ render: HtmlRender, client: EnvironmentClient) -> String? {
        cache.object(forKey: key(render, client) as NSString) as String?
    }

    func load(_ render: HtmlRender, client: EnvironmentClient) async throws(HostFileProblem) -> String {
        if let hit = cached(render, client: client) { return hit }
        let html = try await client.page(render)
        hold(html, for: render, client: client)
        return html
    }

    func hold(_ html: String, for render: HtmlRender, client: EnvironmentClient) {
        cache.setObject(html as NSString, forKey: key(render, client) as NSString, cost: html.utf8.count)
    }

    /// The page as a file named after its title, written once, for Share.
    func file(for render: HtmlRender, html: String) -> URL? {
        if let url = files[render.pageId] { return url }
        let dir = FileManager.default.temporaryDirectory.appending(path: "pages/\(render.pageId)")
        let url = dir.appending(path: render.fileName)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try Data(html.utf8).write(to: url)
        } catch {
            return nil
        }
        files[render.pageId] = url
        return url
    }
}

// MARK: - the web view

extension HtmlRenderTheme {
    /// The desktop's tokens as the page's variables, the ones
    /// useHtmlRenderTheme.ts reads from index.css: the page's ground and ink,
    /// the accent, the page's own link blue, the status colours, and the
    /// palette's busy series. A change of scheme reaches a loaded page as a
    /// message (`updateScript`), never a reload.
    static func phone(_ scheme: ColorScheme) -> HtmlRenderTheme {
        let dark = scheme == .dark
        func css(_ token: TokenValue) -> String { token.of(dark: dark).css }
        let tokens = Tokens(
            background: css(TokenValues.background), foreground: css(TokenValues.foreground),
            accent: css(TokenValues.accent), link: css(TokenValues.linkColor),
            success: css(TokenValues.success), warning: css(TokenValues.warning), danger: css(TokenValues.destructive),
            info: css(TokenValues.info), violet: css(TokenValues.threadViolet), cyan: css(TokenValues.threadCyan),
            busy: css(TokenValues.pageBusy)
        )
        return HtmlRenderTheme(tokens: tokens, dark: dark)
    }
}

/// A page in a WKWebView of its own: no shared cookies or storage, an
/// origin no host answers (the page is the agent's, never the host's), the
/// theme in the URL fragment the page's bootstrap reads before first paint
/// and in a message when the appearance changes. Inline it reports its
/// content height and never scrolls; full screen it scrolls and hands its
/// links out.
private struct PageWebView: UIViewRepresentable {
    let html: String
    let render: HtmlRender
    let theme: HtmlRenderTheme
    let interactive: Bool
    var onPainted: () -> Void = {}
    var onContentHeight: (CGFloat) -> Void = { _ in }
    var onLink: (URL) -> Void = { _ in }

    /// The bootstrap measures a framed page; a top-level page measures itself here, the same way.
    private static let sizeScript = """
    (function(){var h,z=function(){var r=document.documentElement,v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h)return;h=v;window.webkit.messageHandlers.tcSize.postMessage(v);};if(window.ResizeObserver){var o=new ResizeObserver(z);o.observe(document.documentElement);if(document.body)o.observe(document.body);}window.addEventListener("load",z);z();})();
    """

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        if !interactive {
            configuration.userContentController.add(WeakHandler(context.coordinator), name: "tcSize")
            configuration.userContentController.addUserScript(WKUserScript(source: Self.sizeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.isScrollEnabled = interactive
        view.scrollView.contentInsetAdjustmentBehavior = interactive ? .automatic : .never
        view.allowsLinkPreview = interactive
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        context.coordinator.theme = theme
        view.loadHTMLString(html, baseURL: baseURL)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        guard context.coordinator.theme != theme else { return }
        context.coordinator.theme = theme
        view.evaluateJavaScript(theme.updateScript)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "tcSize")
    }

    private var baseURL: URL? {
        var components = URLComponents()
        components.scheme = "https"
        components.host = "page.temp-code.invalid"
        components.path = "/\(render.assetPath)"
        components.percentEncodedFragment = String(theme.fragment.dropFirst())
        return components.url
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var parent: PageWebView
        var theme: HtmlRenderTheme?

        init(_ parent: PageWebView) {
            self.parent = parent
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.onPainted()
        }

        // The page's own load is the only navigation; a link opens in Safari.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            if action.navigationType == .linkActivated, let url = action.request.url {
                if ["http", "https"].contains(url.scheme ?? "") { parent.onLink(url) }
                return .cancel
            }
            return action.targetFrame?.isMainFrame == false || action.navigationType == .other ? .allow : .cancel
        }

        // The bootstrap gives a top-level page's links target=_blank.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") { parent.onLink(url) }
            return nil
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            if let height = message.body as? Double, height.isFinite, height > 0 { parent.onContentHeight(CGFloat(height)) }
        }
    }

    /// The content controller holds its handler strongly; the coordinator must not be held by it.
    @MainActor
    private final class WeakHandler: NSObject, WKScriptMessageHandler {
        weak var target: (any WKScriptMessageHandler)?

        init(_ target: any WKScriptMessageHandler) {
            self.target = target
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            target?.userContentController(controller, didReceive: message)
        }
    }
}
