import Observation
import SwiftUI
import TempCodeClient

// Files beside a file (docs/IOS-DESIGN.md "iPad"): in the desk, where the reader's own width before its paper's
// cap has room (`ReaderCompanionRule.place`), what goes with the file stands in a trailing column that is the panel
// in everything but its content: the panel's width and ground, one hairline on its leading edge, a 44 pt head naming
// it, to the window's foot, shown and hidden by the window's one panel toggle from a Panel button in the reader's bar.
// The viewer keeps one place in the tree through every change (`CompanionLayout`), so a hosted web view, a PDF's
// view or a player is never made again when the column comes or goes or the window turns. Outside the desk none of
// this is drawn: the reader page puts no room in the environment, and every reader lays out as before.

/// What the reader page tells the file's views in the desk: its own width before the paper's cap, his panel
/// toggle, and the cap the file keeps. nil outside the desk.
nonisolated struct ReaderRoom: Equatable, Sendable {
    var width: CGFloat
    var wanted: Bool
    /// The paper's measure, for a kind that keeps one (`ReaderVerbs.keepsMeasure`); nil for the hosted editor.
    var cap: CGFloat?
    var hairline: CGFloat

    /// Where the column goes for a file that has `has` to put beside it.
    func place(has: Bool) -> ReaderCompanionRule.Place? {
        ReaderCompanionRule.place(width: width, hairline: hairline, frame: .desk, has: has, wanted: wanted)
    }
}

extension EnvironmentValues {
    /// The reader page's room in the desk (`FileReaderPage`); nil elsewhere, where every reader is as before.
    @Entry var readerRoom: ReaderRoom? = nil
    /// Drawn inside the companion's column, under its head: a view with a head or a ground of its own drops them.
    @Entry var inCompanion = false
}

extension View {
    /// The reader page's desk on an iPad: the room the file's views read, the page's offer, and the proof's facts.
    /// Off the iPad (`DeskDevice.pad`, fixed for the launch; the page has no offer there) nothing is installed.
    @ViewBuilder
    func readerDesk(room: ReaderRoom?, offer: CompanionOffer?) -> some View {
        if DeskDevice.pad, let offer { modifier(ReaderDesk(room: room, offer: offer)) } else { self }
    }
}

private struct ReaderDesk: ViewModifier {
    let room: ReaderRoom?
    let offer: CompanionOffer
    #if DEBUG
    /// The owner of the reader's proof facts (`CompanionNotes`).
    @State private var notesOwner = UUID()
    @Environment(DeskState.self) private var desk: DeskState?
    #endif

    func body(content: Content) -> some View {
        content
            .environment(\.readerRoom, room)
            .environment(offer)
            #if DEBUG
            .onChange(of: room.map { CompanionNotes(width: $0.width, stands: offer.stands, offered: offer.kind != nil, drawn: offer.drawn) }, initial: true) { _, notes in
                // Out of the desk the facts go; in it they are this page's.
                if let notes { notes.write(owner: notesOwner) } else { CompanionNotes.release(owner: notesOwner) }
            }
            .onDisappear { CompanionNotes.release(owner: notesOwner) }
            .task { await launchCompanion() }
            #endif
    }

    #if DEBUG
    /// `TC_TEST_PANEL=comments|notes|frameNotes|meeting`: once per launch, the window's toggle on for the reader's
    /// column once the file offers that kind, whatever an earlier row saved. The offer gets up to 3 s to come.
    private func launchCompanion() async {
        guard let word = TestHooks.panel, ReaderCompanionRule.Kind(rawValue: word) != nil, let desk, desk.frame.isDesk, TestHooks.once("companion") else { return }
        for _ in 0..<30 where offer.kind?.rawValue != word { try? await Task.sleep(for: .milliseconds(100)) }
        if offer.kind?.rawValue == word, !desk.panelWanted { desk.pressCompanion(byKey: true) }
    }
    #endif
}

/// What the file's view offers the reader page (`ReaderCompanionRule.Claim`): what it has to stand beside the file
/// where there is room, and whether it stands. Observed by the page's bar and its paper cap.
@MainActor @Observable
final class CompanionOffer {
    private(set) var claim = ReaderCompanionRule.Claim<UUID>()

    var kind: ReaderCompanionRule.Kind? { claim.kind }
    var stands: Bool { claim.stands }
    /// The page's paper cap is lifted for a kind that stands its own column.
    var spreadStands: Bool { claim.spreadStands }
    #if DEBUG
    /// The file's view has drawn its first page (the hosted editor's paint): the proof's `reader.ready`.
    var drawn = false
    #endif

    func offer(_ kind: ReaderCompanionRule.Kind, stands: Bool, ownsLayout: Bool, by owner: UUID) {
        var next = claim
        next.offer(kind, stands: stands, ownsLayout: ownsLayout, by: owner)
        if next != claim { claim = next }
    }

    func withdraw(by owner: UUID) {
        var next = claim
        next.withdraw(by: owner)
        if next != claim { claim = next }
    }
}

/// The column: the panel's ground (`PanelGround`), a hairline on its leading edge, a 44 pt head with the
/// companion's name as the panel's head names its section, then the content under it, to the window's foot. Shut,
/// it is nothing: no subview, no touch, no VoiceOver.
struct ReaderCompanion<Content: View>: View {
    let kind: ReaderCompanionRule.Kind
    let shown: Bool
    @ViewBuilder let content: Content
    @Environment(\.readerImmersive) private var immersive

    var body: some View {
        if shown {
            VStack(spacing: 0) {
                // A document's comments bring their own head, the comments page's, on this same ground.
                if kind != .comments {
                    Text(kind.title)
                        .textStep(.title, weight: .semibold)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                        .padding(.horizontal, Layout.textEdge)
                }
                content
                    .environment(\.inCompanion, true)
                    // Rows, headers, empty states and the foot's fade take the sidebar's ground, as in the panel.
                    .environment(\.columnGround, .sidebar)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            // The bars hidden by a tap on the page: the column's words go with them, its ground stays.
            .opacity(immersive ? 0 : 1)
            .allowsHitTesting(!immersive)
            .accessibilityHidden(immersive)
            // The rest past the hairline is the panel's width.
            .padding(.leading, Hairline.thickness(scale: scale))
            .background(PanelGround.color.ignoresSafeArea(.container, edges: .bottom))
            .overlay(alignment: .leading) {
                Hairline(axis: .vertical)
                    .ignoresSafeArea(.container, edges: .bottom)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("reader-companion")
        }
    }

    @Environment(\.displayScale) private var scale
}

/// Reads whether it is drawn inside an iPad's companion column, for a kind's own view that draws a different foot
/// there. iPad only.
struct InCompanionReader<Content: View>: View {
    @ViewBuilder let content: (Bool) -> Content
    @Environment(\.inCompanion) private var inCompanion

    var body: some View { content(inCompanion) }
}

/// The field at the foot of an iPad's companion column (a document's comments, a video's frame notes): the kit's
/// field (`tcField`) and the send circle the agent's bar draws, on the column's one ground, from the 16 pt edge.
struct CompanionComposer: View {
    let placeholder: String
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    let busy: Bool
    let sendLabel: String
    var identifier: String? = nil
    let send: () -> Void

    var body: some View {
        let ready = !busy && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        HStack(alignment: .bottom, spacing: Layout.tagGap) {
            TextField(placeholder, text: $text, prompt: Text(placeholder).foregroundStyle(Ink.faint), axis: .vertical)
                .textStep(.title)
                .lineLimit(1...4)
                .focused(focused)
                // Locked while a post is on its way: the words sent are the words he sees.
                .disabled(busy)
                .tcField(focused: focused.wrappedValue)
            Button(action: send) {
                ZStack {
                    Circle().fill(ready ? Tint.primary : Surface.muted)
                    Glyph(.arrowUp).foregroundStyle(ready ? Tint.primaryInk : Ink.muted)
                }
                .frame(width: ComposerMetrics.control, height: ComposerMetrics.control)
                // The circle's touch is the 44 pt square round it, level with the field's foot.
                .frame(width: Layout.hitTarget, height: Layout.hitTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .disabled(!ready)
            .animation(Motion.crossFade, value: ready)
            .accessibilityLabel(sendLabel)
            .accessibilityIdentifier(identifier ?? "companion-send")
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
    }
}

/// The reader bar's Panel button in the desk: the thread's Panel button (`PanelButton`) in glyph and form, pressed
/// while the column stands, so he learns one control; it works the window's one panel toggle.
struct CompanionButton: View {
    let kind: ReaderCompanionRule.Kind
    @Environment(DeskState.self) private var desk: DeskState?

    var body: some View {
        // The thread's Panel button's own toggle (`DeskToggleGlyph`): one control in both places.
        DeskToggleGlyph(PanelGlyph.panel, on: desk?.panelWanted ?? false, label: kind.title, size: .large) { press() }
            .accessibilityIdentifier("reader-panel")
        // ⇧⌘R does what this button does while it shows (Desk/DeskCommands.swift).
        .deskPanelKey { desk?.pressCompanion(byKey: true) }
    }

    /// The window's one toggle (`DeskState.pressCompanion`): a press shuts the column as surely as it opens it, and
    /// nothing is opened on Notes for a visit.
    private func press() {
        desk?.pressCompanion()
    }
}

/// What goes with a file, as a kind hands it to its spread (`ReaderSpread`'s `with`): on an iPad it steps out of the
/// file's own column while a kind's column stands for it in the desk, and shows in that column. Off the iPad
/// (`DeskDevice.pad`, fixed for the launch) it is the view itself, untouched.
extension View {
    @ViewBuilder
    func companionAway() -> some View {
        if DeskDevice.pad { CompanionAway(content: self) } else { self }
    }
}

/// The file's own copy of what goes with it, inside the file's column: drawn unless a kind's column stands for it
/// in the desk (`CompanionOffer.spreadStands`), so the same words are never shown twice; inside that column it is
/// always drawn. iPad only (`companionAway()`).
struct CompanionAway<Content: View>: View {
    let content: Content
    @Environment(CompanionOffer.self) private var offer: CompanionOffer?
    @Environment(\.inCompanion) private var inCompanion

    var body: some View {
        if inCompanion || offer?.spreadStands != true { content }
    }
}

/// Reads whether a kind's column stands for it in the desk, for a kind whose own column lays out what goes with the
/// file by itself (a deck's notes under its slide). False off the desk.
struct CompanionStandsReader<Content: View>: View {
    @ViewBuilder let content: (Bool) -> Content
    @Environment(CompanionOffer.self) private var offer: CompanionOffer?

    var body: some View { content(offer?.spreadStands == true) }
}

/// The file and its column. With neither a column nor a cap (off the desk, and wherever the desk has no room) the
/// file is placed and proposed exactly as the old direct path did: the whole bounds, from the leading top corner.
/// In the desk the file's column takes the viewer's width while the column stands, under its paper's cap, centred
/// (`ReaderCompanionRule.fileColumn`), and the column trails it; shut, the column is no subview at all. The file is
/// always the first subview, so its identity never changes with the column.
private nonisolated struct CompanionLayout: SwiftUI.Layout {
    /// The viewer's width while the column stands; nil: the file takes the whole.
    let thing: CGFloat?
    /// The paper's cap the file keeps here while the page has lifted its own; nil: none.
    let cap: CGFloat?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions()
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let file = subviews.first else { return }
        let standing = subviews.count == 2 ? thing : nil
        if standing == nil, cap == nil {
            file.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
            return
        }
        let column = ReaderCompanionRule.fileColumn(width: bounds.width, thing: standing, cap: cap)
        file.place(
            at: CGPoint(x: bounds.minX + column.x + column.width / 2, y: bounds.midY), anchor: .center,
            proposal: ProposedViewSize(width: column.width, height: bounds.height))
        if let standing {
            // The column takes the rest: its hairline, then the panel's width.
            subviews[1].place(at: CGPoint(x: bounds.minX + standing, y: bounds.minY), proposal: ProposedViewSize(width: max(0, bounds.width - standing), height: bounds.height))
        }
    }
}

/// A kind that lays out its own file and companion (`ReaderSpread`) wherever no fold divides it: one tree in
/// every frame and every state, so the viewer is never made again. Outside the desk (no room) the file's own
/// column takes the whole, exactly as before. In the desk the file's column sits in the viewer's width under its
/// paper's cap and the column stands beside it; the kind offers the reader page its companion and writes the
/// proof's two notes.
struct CompanionField<Single: View, With: View>: View {
    let room: ReaderRoom?
    let kind: ReaderCompanionRule.Kind
    let has: Bool
    /// The width the kind was given (under the page's cap until the page lifts it).
    let own: CGFloat
    let single: Single
    let with: With
    @Environment(CompanionOffer.self) private var offer: CompanionOffer?
    @State private var owner = UUID()

    var body: some View {
        let place = room?.place(has: has)
        let stands = room.map { ReaderCompanionRule.standsIn(place, own: own, reader: $0.width) } ?? false
        // While the column is wanted the page lifts its paper's cap for this kind, which keeps it here instead, inside
        // the viewer's width.
        let capped = place?.stands == true
        // The file is the sole child, unwrapped: no frame, no environment write. Its place is the layout's alone.
        CompanionLayout(thing: stands ? place?.thing : nil, cap: capped ? room?.cap : nil) {
            single
            ReaderCompanion(kind: kind, shown: stands) { with }
        }
        .onChange(of: CompanionState(place: place, stands: stands), initial: true) { _, now in
            // No room (off the desk, or the window shrunk under it): nothing is offered, so More has Comments again.
            guard room != nil else { offer?.withdraw(by: owner); return }
            if let shown = now.place {
                offer?.offer(kind, stands: shown.stands, ownsLayout: true, by: owner)
            } else {
                offer?.withdraw(by: owner)
            }
        }
        .onDisappear { offer?.withdraw(by: owner) }
    }
}

private struct CompanionState: Equatable {
    var place: ReaderCompanionRule.Place?
    var stands: Bool
}

#if DEBUG
/// The proof's notes (scripts/lib/pad_check.py `check_reader`), written by the reader page whenever it is on screen
/// in the desk, with a companion or without: the reader's own width before its paper's cap; whether the companion
/// stands beside the file (`none` where there is no room, nothing to stand, or the column is shut); and whether the
/// file offers one at all (`companion.offered`), so a file with nothing to put beside it is not read as a column
/// wrongly kept away.
nonisolated struct CompanionNotes: Equatable {
    var width: CGFloat
    var stands: Bool
    var offered: Bool
    /// The file's view has drawn its first page (`CompanionOffer.drawn`): the reader is ready to shoot
    /// (`reader.ready`, the pad set's wait for files-document), with its companion beside it or not.
    var drawn: Bool

    static let keys = ["reader.width", "companion", "companion.offered", "reader.ready"]

    /// Owned by the reader page that writes them (`PadOwnedNotes`), so the next screen's report never carries them.
    @MainActor func write(owner: UUID) {
        PadOwnedNotes.note("reader.width", "\(Int(width.rounded()))", owner: owner)
        PadOwnedNotes.note("companion", stands ? "beside" : "none", owner: owner)
        PadOwnedNotes.note("companion.offered", offered ? "1" : "0", owner: owner)
        // The document has drawn, whether or not its companion stands (that is `companion`, judged by size).
        PadOwnedNotes.note("reader.ready", drawn ? "1" : "0", owner: owner)
    }

    /// The reader left the screen, or its window left the desk: its facts go with it.
    @MainActor static func release(owner: UUID) {
        for key in keys { PadOwnedNotes.release(key, owner: owner) }
    }
}
#endif

#if DEBUG
/// The proof's paint of the item a thread shows (iPad only): the item whose viewer (a PDF's first page laid out,
/// the hosted editor's own paint message) last said it drew.
@MainActor @Observable
final class ItemPaint {
    private(set) var drawn: String?

    func mark(_ item: String, drawn now: Bool) {
        if now { drawn = item } else if drawn == item { drawn = nil }
    }
}

/// What a viewer reports its paint through: the paint and the item it was made for, so a viewer of an item shown
/// before, reporting late, never marks the one shown now.
struct ItemDrawn {
    let item: String
    let paint: ItemPaint

    func mark(_ drawn: Bool) { paint.mark(item, drawn: drawn) }
}

extension EnvironmentValues {
    /// Set by an iPad's item page alone (`ItemPaintNote`); nil elsewhere, where a viewer reports nothing.
    @Entry var itemDrawn: ItemDrawn? = nil
}

/// An iPad item page's `item.ready`: 1 once the item shown has drawn, 0 while it has not, released when the page
/// has no item or leaves. Its state lives here, made only where the iPad branch adds it.
struct ItemPaintNote: ViewModifier {
    let item: String?
    @State private var paint = ItemPaint()
    @State private var owner = UUID()

    func body(content: Content) -> some View {
        content
            .environment(\.itemDrawn, item.map { ItemDrawn(item: $0, paint: paint) })
            .onChange(of: ItemReady(item: item, drawn: item != nil && paint.drawn == item), initial: true) { _, now in
                if now.item == nil { PadOwnedNotes.release("item.ready", owner: owner) } else { PadOwnedNotes.note("item.ready", now.drawn ? "1" : "0", owner: owner) }
            }
            .onDisappear { PadOwnedNotes.release("item.ready", owner: owner) }
    }
}

/// The item shown and whether its viewer has drawn: the proof's `item.ready`.
private struct ItemReady: Equatable {
    let item: String?
    let drawn: Bool
}
#endif
