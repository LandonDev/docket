import SwiftUI
import TempCodeClient
import TempCodeContract

/// One look on the stage (docs/IOS-DESIGN.md "Prototype: the looks are the
/// hero"; the desktop's LookStage), a pushed page as the Files reader's
/// picture is: the picture fitted, pinch to zoom, a swipe to the next or the
/// last look of its round, the caption with Build this or Open build, and
/// his notes. A phone keeps the caption under the picture and the notes in
/// a sheet; a frame with room for a column sets the caption and the notes
/// beside the picture. Compare, where two frames of 320 pt fit, sets two to
/// four looks of the round side by side, each with its caption. Nothing of
/// a look's live address shows: it is a loopback address on its host.
struct LookStage: View {
    let client: EnvironmentClient
    let route: LookStageRoute
    @State private var current: String
    @State private var comparing = false
    @State private var notesOpen = false
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    init(client: EnvironmentClient, route: LookStageRoute) {
        self.client = client
        self.route = route
        _current = State(initialValue: route.lookId)
    }

    var body: some View {
        let doc = client.looks[route.sessionId]?.doc
        let look = doc?.looks.first { $0.id == current } ?? doc?.looks.first { $0.id == route.lookId }
        let round = look.map { LookRules.looksOfRound(doc?.looks ?? [], $0.round) } ?? []
        // The bar's Compare reads the width the page last had; the page itself lays out from its own proxy, so no
        // write of the size ever feeds back into the layout that measured it.
        let compare = LookRules.compareCount(width: width - 2 * Layout.textEdge, spacing: LooksLayout.tileGap, looks: round.count)
        let title = (doc.map { LookRules.roundsOf($0.looks).count > 1 } ?? false) ? look.map { LookRules.roundTitle($0.round) } ?? "Looks" : "Looks"
        GeometryReader { proxy in
            page(doc, look, round, size: proxy.size)
                .onChange(of: proxy.size.width, initial: true) { _, now in width = now }
        }
        .tcGround()
        .navigationTitle(title)
        .tcTitle(title)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if compare > 0 {
                    Button(comparing ? "Done" : "Compare") {
                        withAnimation(Motion.layout) { comparing.toggle() }
                    }
                    .accessibilityIdentifier("look-compare")
                }
            }
        }
        .task(id: client.status.transport == .open) {
            guard client.status.transport == .open, client.looks[route.sessionId]?.doc == nil else { return }
            await client.loadLooks(route.sessionId)
        }
        // The proof's `TC_TEST_OPEN=compare|notes` (TestHooks.swift), once the push has settled; nil in a Release build.
        .task {
            guard TestHooks.open == "compare" || TestHooks.open == "notes" else { return }
            try? await Task.sleep(for: .seconds(ShellPose.foldSettle * 4))
            if TestHooks.open == "compare" { comparing = true } else { notesOpen = true }
        }
    }

    @ViewBuilder
    private func page(_ doc: ThreadLooks?, _ look: Look?, _ round: [Look], size: CGSize) -> some View {
        let room = size.width - 2 * Layout.textEdge
        let compare = LookRules.compareCount(width: room, spacing: LooksLayout.tileGap, looks: round.count)
        if let doc, let look {
            if comparing, compare > 0 {
                let looks = LookRules.compareStart(round: round, from: look.id, count: compare)
                if typeSize.isAccessibilitySize {
                    ScrollView { compareBody(doc, looks) }
                } else {
                    compareBody(doc, looks)
                }
            } else if room >= LookRules.tileMin + LooksLayout.tileGap + LooksLayout.stageColumn {
                HStack(alignment: .top, spacing: LooksLayout.tileGap) {
                    pager(round, height: max(0, size.height - LooksLayout.tileGap))
                        .padding(.top, LooksLayout.tileGap)
                    LookNotes(client: client, doc: doc, look: look) {
                        VStack(alignment: .leading, spacing: LooksLayout.tileGap) {
                            LookCaption(doc: doc, look: look, lines: 4)
                            LookPress(client: client, doc: doc, look: look, fill: true)
                        }
                        .padding(.vertical, LooksLayout.tileGap)
                    }
                    .frame(width: LooksLayout.stageColumn)
                }
                .padding(.leading, Layout.textEdge)
            } else {
                let height = LookRules.fittedHeight(look, width: room, limit: size.height - 2 * LooksLayout.tileGap)
                ScrollView {
                    VStack(spacing: LooksLayout.captionGap) {
                        pager(round, height: height)
                        LookCaption(doc: doc, look: look, lines: 3, showNotes: { notesOpen = true }) {
                            LookPress(client: client, doc: doc, look: look)
                        }
                        .padding(.horizontal, Layout.textEdge)
                        .padding(.top, typeSize.isAccessibilitySize ? 0 : ButtonMetrics.smallOutset)
                    }
                    .padding(.vertical, LooksLayout.tileGap)
                }
                .sheet(isPresented: $notesOpen) {
                    LookNotesSheet(client: client, sessionId: route.sessionId, lookId: look.id)
                }
            }
        } else {
            EmptyState("This look is gone")
        }
    }

    /// The round's looks, one a page: a swipe goes to the next or the last.
    private func pager(_ round: [Look], height: CGFloat) -> some View {
        ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: 0) {
                ForEach(round, id: \.id) { look in
                    LookPicture(client: client, look: look, zoomable: true)
                        .frame(maxWidth: .infinity, maxHeight: height, alignment: .top)
                        .padding(.horizontal, Layout.textEdge)
                        .containerRelativeFrame(.horizontal)
                        .id(look.id)
                }
            }
            .scrollTargetLayout()
        }
        .frame(height: height)
        .scrollTargetBehavior(.paging)
        .scrollIndicators(.hidden)
        .scrollPosition(id: Binding(get: { current }, set: { if let id = $0 { current = id } }))
        .accessibilityIdentifier("look-stage")
    }

    /// Two to four looks of the round side by side, each with its caption and its press.
    private func compareBody(_ doc: ThreadLooks, _ looks: [Look]) -> some View {
        HStack(alignment: .top, spacing: LooksLayout.tileGap) {
            ForEach(looks, id: \.id) { look in
                VStack(alignment: .leading, spacing: LooksLayout.captionGap) {
                    LookPicture(client: client, look: look, inGrid: true)
                    LookCaption(doc: doc, look: look) {
                        LookPress(client: client, doc: doc, look: look)
                    }
                }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(Layout.textEdge)
        .accessibilityIdentifier("look-compare-body")
    }
}
