import SwiftUI
import TempCodeClient

// The measure's kit (docs/IOS-DESIGN.md "iPad"): a screen in the desk's detail column reads at the width its
// kind reads at, centred, never stretched. The screen asks for its own measure on its outermost view; the
// modifier measures the screen's own width, insets its scroll content to the column and publishes the measure
// for `tcBottomBar` and the rows. Outside the desk, and for `.column`, nothing changes: no margin is set and
// the extra is 0.

extension EnvironmentValues {
    /// What `.pageMeasure(_:)` added beside each side of the screen's scroll content, beyond the edge every
    /// row already keeps: 0 outside the desk, for `.column`, and with no measure. The transcript reads it: its list
    /// takes no margin in the desk and its rows carry the extra themselves (`TranscriptMeasure`).
    @Entry var pageMeasureExtra: CGFloat = 0
}

extension View {
    /// The screen reads at `measure` in the desk, centred; outside the desk nothing changes. Put it on the
    /// screen's outermost view (outside its dock), once: it publishes \.pageMeasure to the screen and insets
    /// the screen's own scroll content. Never on a wrapper round a route. `holder` is what the screen scrolls in:
    /// a `List` (the default) or a `ScrollView`, which take the measure's margin differently under the sidebar.
    /// On a phone the view comes back untouched (`DeskDevice.pad` is fixed for the launch): no modifier at all.
    @ViewBuilder
    func pageMeasure(_ measure: PageMeasure, in holder: PageMeasureInsets.Holder = .list) -> some View {
        if DeskDevice.pad {
            modifier(DeskPageMeasure(measure: measure, holder: holder))
        } else {
            self
        }
    }
}

/// The measure on an iPad, mounted through every size so crossing 1,000 pt keeps the screen's views. Off the desk it
/// does no work and changes nothing: the margin is nil (the system's own, which is what the screen had: the shell's
/// columns set no horizontal scroll-content margin above a screen), the two environment values are left as they
/// came, and the geometry transform answers 0 without reading the proxy, so the width is not tracked.
private struct DeskPageMeasure: ViewModifier {
    let measure: PageMeasure
    let holder: PageMeasureInsets.Holder
    @Environment(\.shellFrame) private var frame
    #if DEBUG
    /// Where the page holding this screen starts in the detail (`DiffBeside`): the notes are in the detail's space.
    @Environment(\.pageMeasureOrigin) private var origin
    #endif
    /// The screen's own width and side safe insets in the desk, measured once per change (never per frame of a
    /// scroll); 0 off it.
    @State private var width: CGFloat = 0
    @State private var safe = SideInsets()
    #if DEBUG
    /// The proof's notes are this screen's while it is on screen (`PadOwnedNotes`), never carried to the next.
    @State private var owner = UUID()
    private static let notes = ["measure.kind", "measure.left", "measure.right"]
    #endif

    func body(content: Content) -> some View {
        let desk = frame.isDesk
        let margin = desk ? PageMeasureInsets.scrollMargin(measure, width: width, frame: frame) : nil
        let measure = measure
        content
            // A list's margin counts that side's safe inset in (`PageMeasureInsets.side`): the detail runs under the
            // sidebar, whose width is its leading safe inset, and a list takes the larger of the two, not their sum.
            // nil off the desk: the system's own.
            .contentMargins(.leading, PageMeasureInsets.side(margin, safe: safe.leading, holder: holder), for: .scrollContent)
            .contentMargins(.trailing, PageMeasureInsets.side(margin, safe: safe.trailing, holder: holder), for: .scrollContent)
            .transformEnvironment(\.pageMeasure) { if desk { $0 = measure } }
            .transformEnvironment(\.pageMeasureExtra) { if desk { $0 = margin ?? 0 } }
            .onGeometryChange(for: CGFloat.self) { proxy in desk ? proxy.size.width : 0 } action: { width = $0 }
            .onGeometryChange(for: SideInsets.self) { proxy in
                desk && holder == .list ? SideInsets(leading: proxy.safeAreaInsets.leading, trailing: proxy.safeAreaInsets.trailing) : SideInsets()
            } action: { safe = $0 }
            #if DEBUG
            // The proof's notes (pad_check.py --explain), in the screen's own space, which is the detail's when the
            // screen fills it: the rows' leading and trailing edges, an edge in from the column.
            .onChange(of: "\(frame.rawValue) \(width) \(origin)", initial: true) { noteMeasure(desk: desk) }
            // Back on screen after a push over it: its notes again.
            .onAppear { noteMeasure(desk: desk) }
            .onDisappear { for key in Self.notes { PadOwnedNotes.release(key, owner: owner) } }
            #endif
    }

    #if DEBUG
    private func noteMeasure(desk: Bool) {
        guard desk, width > 0 else {
            for key in Self.notes { PadOwnedNotes.release(key, owner: owner) }
            return
        }
        PadOwnedNotes.note("measure.kind", measure.rawValue, owner: owner)
        guard measure != .column else {
            PadOwnedNotes.release("measure.left", owner: owner)
            PadOwnedNotes.release("measure.right", owner: owner)
            return
        }
        let inset = measure.sideInset(width: width, frame: frame)
        let edges = BesideRules.measureEdges(origin: origin, chat: width, inset: inset)
        PadOwnedNotes.note("measure.left", String(Int(edges.left.rounded())), owner: owner)
        PadOwnedNotes.note("measure.right", String(Int(edges.right.rounded())), owner: owner)
    }
    #endif
}

/// A screen's side safe insets alone: the keyboard's bottom inset never redraws the screen through them.
private nonisolated struct SideInsets: Equatable, Sendable {
    var leading: CGFloat = 0
    var trailing: CGFloat = 0
}
