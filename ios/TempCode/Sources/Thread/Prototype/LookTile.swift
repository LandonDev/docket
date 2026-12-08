import SwiftUI
import TempCodeClient
import TempCodeContract

/// One look as a tile (docs/IOS-DESIGN.md "Prototype: the looks are the
/// hero"): its picture at its own shape, then its letter and title on one
/// line with the count of his notes when there are any, its one line under
/// it, and at the tile's end Build this, or Open build once picked. A tap on
/// the picture or the words opens the look on the stage.
struct LookTile: View {
    let client: EnvironmentClient
    let doc: ThreadLooks
    let look: Look
    let inGrid: Bool
    let open: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: LooksLayout.captionGap) {
            Button(action: open) {
                LookPicture(client: client, look: look, inGrid: inGrid)
            }
            .buttonStyle(.pressableStatic)
            .accessibilityIdentifier("look-tile-\(look.id)")
            LookCaption(doc: doc, look: look, open: open) {
                LookPress(client: client, doc: doc, look: look)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }
}

/// The caption uses the tile's full width. At accessibility sizes the action follows the words.
struct LookCaption<Trailing: View>: View {
    let doc: ThreadLooks
    let look: Look
    var lines = 2
    var open: (() -> Void)?
    var showNotes: (() -> Void)?
    @ViewBuilder var trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let notes = LookRules.notesOn(doc, look.id).count
        LookCaptionLayout(
            stacksAction: typeSize.isAccessibilitySize,
            lineGap: LooksLayout.lineGap,
            inlineActionGap: Layout.rowGap,
            stackedActionGap: LooksLayout.captionGap
        ) {
            if let open {
                Button(action: open) { heading(notes) }
                    .buttonStyle(.pressableStatic)
                    .accessibilityValue(look.note)
            } else {
                heading(notes)
            }
            VStack(alignment: .leading) {
                if !look.note.isEmpty {
                    if let open {
                        Button(action: open) { detail }
                            .buttonStyle(.pressableStatic)
                            .accessibilityHidden(true)
                    } else {
                        detail
                    }
                }
            }
            VStack(alignment: .leading) { trailing() }
        }
    }

    private func heading(_ notes: Int) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
                Text(LookRules.letterOf(doc.looks, look.id))
                    .textStep(.title, weight: .medium, tint: Ink.muted)
                Text(look.title)
                    .textStep(.title, weight: .medium)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                if showNotes == nil, notes > 0 {
                    NoteCount(count: notes)
                }
            }
            .accessibilityElement(children: .combine)
            if let showNotes {
                Button(action: showNotes) {
                    NoteCount(count: notes)
                        .frame(minWidth: Layout.hitTarget, alignment: .leading)
                        .contentShape(NoteCountHitShape(minHeight: Layout.hitTarget))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("look-notes")
            }
        }
    }

    private var detail: some View {
        Text(look.note)
            .textStep(.meta)
            .lineLimit(typeSize.isAccessibilitySize ? nil : lines)
            .fixedSize(horizontal: false, vertical: true)
            .multilineTextAlignment(.leading)
    }
}

extension LookCaption where Trailing == EmptyView {
    init(doc: ThreadLooks, look: Look, lines: Int = 2) {
        self.init(doc: doc, look: look, lines: lines) { EmptyView() }
    }
}

/// Places the three parts of a caption without letting the button set its line spacing.
private struct LookCaptionLayout: SwiftUI.Layout {
    let stacksAction: Bool
    let lineGap: CGFloat
    let inlineActionGap: CGFloat
    let stackedActionGap: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let (width, frames) = measure(proposal.width, subviews)
        if stacksAction {
            return CGSize(width: width, height: frames[2].maxY)
        }
        // Keep the next tile in place when the detail rises beside the action.
        let rowBottom = max(frames[0].maxY, frames[2].maxY)
        let detailHeight = frames[1].height
        let gap = detailHeight > 0 ? lineGap : 0
        return CGSize(width: width, height: rowBottom + detailHeight + gap)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (_, frames) = measure(bounds.width, subviews)
        for (view, frame) in zip(subviews, frames) {
            view.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: nil)
            )
        }
    }

    private func measure(_ proposedWidth: CGFloat?, _ subviews: Subviews) -> (CGFloat, [CGRect]) {
        let availableWidth = proposedWidth.flatMap { $0.isFinite ? $0 : nil }
        let action = subviews[2].dimensions(in: ProposedViewSize(width: stacksAction ? availableWidth : nil, height: nil))
        let actionGap = action.width > 0 ? inlineActionGap : 0
        let width: CGFloat
        if let availableWidth {
            width = availableWidth
        } else {
            let title = subviews[0].sizeThatFits(.unspecified).width
            let detail = subviews[1].sizeThatFits(.unspecified).width
            width = stacksAction ? max(title, detail, action.width) : max(title + actionGap + action.width, detail)
        }
        let titleWidth = stacksAction ? width : max(0, width - action.width - actionGap)
        let title = subviews[0].dimensions(in: ProposedViewSize(width: titleWidth, height: nil))
        let detail = subviews[1].dimensions(in: ProposedViewSize(width: width, height: nil))
        let detailGap = detail.height > 0 ? lineGap : 0

        if stacksAction {
            let detailTop = title.height + detailGap
            let actionGap = action.height > 0 ? stackedActionGap : 0
            return (width, [
                CGRect(x: 0, y: 0, width: titleWidth, height: title.height),
                CGRect(x: 0, y: detailTop, width: width, height: detail.height),
                CGRect(x: 0, y: detailTop + detail.height + actionGap, width: action.width, height: action.height),
            ])
        }

        let baseline = max(title[.firstTextBaseline], action[.firstTextBaseline])
        let titleTop = baseline - title[.firstTextBaseline]
        let actionTop = baseline - action[.firstTextBaseline]
        let actionLeading = width - action.width
        let detailTop = LookRules.inlineCaptionDetailTop(
            titleBottom: titleTop + title.height,
            actionBottom: actionTop + action.height,
            detailWidth: detail.width,
            actionLeading: actionLeading,
            gap: detailGap
        )
        return (width, [
            CGRect(x: 0, y: titleTop, width: titleWidth, height: title.height),
            CGRect(x: 0, y: detailTop, width: width, height: detail.height),
            CGRect(x: actionLeading, y: actionTop, width: action.width, height: action.height),
        ])
    }
}

/// The count keeps its own height. Its touch extends above and below it.
private nonisolated struct NoteCountHitShape: Shape {
    let minHeight: CGFloat

    func path(in rect: CGRect) -> Path {
        HitShape(radius: 0, outset: max(0, minHeight - rect.height) / 2).path(in: rect)
    }
}

/// The count of his notes on a look: the notes glyph and the number, in the stamp step.
struct NoteCount: View {
    let count: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: LooksLayout.lineGap) {
            Glyph(.noteText, size: .card)
            Text("\(count)")
                .textStep(.stamp)
        }
        .foregroundStyle(Ink.muted)
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(count == 1 ? "1 note" : "\(count) notes")
    }
}

/// A look's one button: Build this, which asks first since a press starts a
/// thread, then `looks.build`; Open build once picked, which opens the
/// pick's thread. A key that cannot operate sees Build this disabled (the
/// page says why on its last line).
struct LookPress: View {
    let client: EnvironmentClient
    let doc: ThreadLooks
    let look: Look
    var fill = false
    @State private var asking = false
    /// The picture on screen when he pressed: the confirm builds that one, never one pinned over it while it was open.
    @State private var seen: String?
    @State private var building = false
    @State private var failure: String?

    var body: some View {
        let press = LookRules.press(doc, look) { id in client.session(id).map { !$0.archived } ?? false }
        Group {
            switch press {
            case .open(let threadId):
                NavigationLink(value: Route.thread(environmentId: client.environment.id, sessionId: threadId, seq: nil)) {
                    Text(press.title)
                }
            case .build:
                Button {
                    seen = look.rev
                    asking = true
                } label: {
                    if building {
                        ProgressView()
                    } else {
                        Text(press.title)
                    }
                }
                .disabled(client.operateBlock != nil || building)
            }
        }
        .tcButton(.secondary, size: fill ? .regular : .small, fill: fill)
        .fixedSize(horizontal: !fill, vertical: false)
        .accessibilityIdentifier("look-press-\(look.id)")
        // The proof's `TC_TEST_OPEN=build`: the first Build this asks (TestHooks.swift); nil in a Release build.
        .onAppear {
            if TestHooks.open == "build", press == .build, TestHooks.once("look-build") {
                seen = look.rev
                asking = true
            }
        }
        .alert(LookRules.buildQuestion(look), isPresented: $asking) {
            Button("Build") { build() }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Couldn't build it", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
    }

    private func build() {
        // The picture was pinned over while he confirmed: nothing starts, and he is told to look again.
        if let changed = LookRules.changed(seen: seen, look) {
            failure = changed
            return
        }
        building = true
        Task {
            defer { building = false }
            do {
                // The answer's thread is the pick's: the press turns to Open build with the looks push.
                _ = try await client.buildLook(doc.sessionId, lookId: look.id, rev: seen)
            } catch {
                // The host's refusal says why (a look pinned again since he saw it among them); the looks read
                // again put the picture as it stands before him.
                failure = ActionError.wrap(error).message
            }
            _ = await client.loadLooks(doc.sessionId)
        }
    }
}

/// Where a look opens on the stage: its thread's host, the thread, the look.
struct LookStageRoute: Hashable, Identifiable {
    let environmentId: String
    let sessionId: String
    let lookId: String

    var id: Self { self }
}
