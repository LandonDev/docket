import SwiftUI
import TempCodeClient

/// An open file's two halves on the Duo (`ReaderHalves`): the thing and what goes with it side by side across an
/// upright band, or above and below one lying across on a table; anywhere else `single`, the file's own column.
/// The page he is on survives a fold through the reader's kept place (`ReaderPlaces`), as a rotation does. On an
/// iPad (`DeskDevice.pad`, fixed for the launch) the desk's adapter takes the file instead (`PadSpread`): there what
/// goes with the file stands in the companion's column where the reader has room, and the file's column keeps one
/// place in the tree. Off the iPad this is the direct path it always was.
struct ReaderSpread<Thing: View, With: View, Single: View>: View {
    /// False: the file has nothing to put beside it (no notes, no comments), so it keeps its column.
    var enabled = true
    /// The desk's own test of whether there is anything to stand beside the file, asked on an iPad alone; nil: the
    /// fold's (`enabled`).
    var desk: (() -> Bool)? = nil
    /// What stands beside the file in the desk's column, by its head's name.
    var companion: ReaderCompanionRule.Kind = .notes
    @ViewBuilder let thing: Thing
    @ViewBuilder let with: With
    /// The file's one column, given both parts as it lays them out itself.
    @ViewBuilder let single: (Thing, With) -> Single
    @State private var hingeMoves = 0

    var body: some View {
        if DeskDevice.pad {
            PadSpread(has: desk?() ?? enabled, kind: companion, single: single(thing, with), with: with)
        } else {
            GeometryReader { proxy in
                let _ = hingeMoves
                let layout = enabled ? ReaderHalves.of(size: proxy.size, division: Duo.divisionBand(proxy)) : nil
                switch layout {
                case .pages(let first, let second), .table(let first, let second):
                    ZStack(alignment: .topLeading) {
                        thing
                            .frame(width: first.width, height: first.height)
                            .offset(x: first.minX, y: first.minY)
                        with
                            .frame(width: second.width, height: second.height)
                            .offset(x: second.minX, y: second.minY)
                    }
                    .frame(width: proxy.size.width, height: proxy.size.height, alignment: .topLeading)
                    #if DEBUG
                    .onAppear { LayoutProbe.note("reader.halves", Self.name(layout)) }
                    #endif
                case nil:
                    single(thing, with)
                    #if DEBUG
                    .onAppear { LayoutProbe.note("reader.halves", "single") }
                    #endif
                }
            }
            .onDuoHingeChange { hingeMoves += 1 }
        }
    }

    #if DEBUG
    private static func name(_ layout: ReaderHalves.Layout?) -> String {
        switch layout {
        case .pages: "pages"
        case .table: "table"
        case nil: "single"
        }
    }
    #endif
}

/// The iPad's spread: the file's own column and the companion's, in one tree in every frame and state
/// (`CompanionField`), the room the reader page's and none while a document's comments hold the column.
private struct PadSpread<Single: View, With: View>: View {
    let has: Bool
    let kind: ReaderCompanionRule.Kind
    let single: Single
    let with: With
    @Environment(\.readerRoom) private var room
    @Environment(CompanionOffer.self) private var offer: CompanionOffer?

    var body: some View {
        GeometryReader { proxy in
            CompanionField(room: offer?.kind == .comments ? nil : room, kind: kind, has: has, own: proxy.size.width, single: single, with: with)
                #if DEBUG
                .onAppear { LayoutProbe.note("reader.halves", "single") }
                #endif
        }
    }
}

/// A document beside its comments (`ReaderHalves`), laid out by one `Layout` so the document never changes its place
/// in the tree: a fold that brings the comments in or takes them away moves the hosted editor's page, never loads it
/// again. Where the file keeps its one column the comments take no room, no touch and no VoiceOver. On an iPad the
/// desk's adapter (`PadBeside`) stands the comments in the companion's column through the same layout instead.
struct ReaderBeside<Thing: View, With: View>: View {
    var enabled = true
    /// The bars are hidden: on the Duo the document takes the whole spread; in the desk the column keeps its place.
    var immersive = false
    @ViewBuilder let thing: Thing
    @ViewBuilder let with: With
    @State private var hingeMoves = 0

    var body: some View {
        if DeskDevice.pad {
            PadBeside(has: enabled, thing: thing, with: with)
        } else {
            GeometryReader { proxy in
                let _ = hingeMoves
                let layout = enabled && !immersive ? ReaderHalves.of(size: proxy.size, division: Duo.divisionBand(proxy)) : nil
                HalvesLayout(layout: layout) {
                    thing
                    with
                        .opacity(layout == nil ? 0 : 1)
                        .allowsHitTesting(layout != nil)
                        .accessibilityHidden(layout == nil)
                }
                #if DEBUG
                .onChange(of: layout, initial: true) { _, now in LayoutProbe.note("reader.halves", now == nil ? "single" : "beside") }
                #endif
            }
            .onDuoHingeChange { hingeMoves += 1 }
        }
    }
}

/// The iPad's document beside its comments: the comments in the companion's column where the reader has room, the
/// document's place in the tree the same whether they stand or not; the claim offered to the reader page.
private struct PadBeside<Thing: View, With: View>: View {
    let has: Bool
    let thing: Thing
    let with: With
    @State private var owner = UUID()
    @Environment(\.readerRoom) private var room
    @Environment(CompanionOffer.self) private var offer: CompanionOffer?

    var body: some View {
        let place = room?.place(has: has)
        let stands = place?.stands == true
        HalvesLayout(layout: nil, beside: stands ? place?.thing : nil) {
            thing
            CompanionSlot(stands: stands) { with }
        }
        #if DEBUG
        .onChange(of: stands, initial: true) { _, now in LayoutProbe.note("reader.halves", now ? "beside" : "single") }
        #endif
        .onChange(of: place, initial: true) { _, now in
            // No room (out of the desk, or the window shrunk under it): nothing is offered, so More has Comments again.
            if room != nil, let now {
                offer?.offer(.comments, stands: now.stands, ownsLayout: false, by: owner)
            } else {
                offer?.withdraw(by: owner)
            }
        }
        .onDisappear { offer?.withdraw(by: owner) }
    }
}

/// The comments' place beside the document on an iPad: the companion's column while it stands; else nothing to see,
/// touch or hear.
private struct CompanionSlot<Content: View>: View {
    let stands: Bool
    @ViewBuilder let content: Content

    var body: some View {
        if stands {
            ReaderCompanion(kind: .comments, shown: true) { content }
        } else {
            content
                .opacity(0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

/// Places the thing and what goes with it in the halves, or beside it in the desk's column, or the thing alone in
/// the whole.
private nonisolated struct HalvesLayout: SwiftUI.Layout {
    let layout: ReaderHalves.Layout?
    /// The desk: the viewer's width while the companion's column stands beside it.
    var beside: CGFloat? = nil

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        proposal.replacingUnspecifiedDimensions()
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        // With nothing to go beside it (no comments yet) the thing is the one subview, and takes the whole.
        guard subviews.count == 2 else {
            subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
            return
        }
        if let beside {
            place(subviews[0], CGRect(x: 0, y: 0, width: beside, height: bounds.height), in: bounds)
            place(subviews[1], CGRect(x: beside, y: 0, width: max(0, bounds.width - beside), height: bounds.height), in: bounds)
            return
        }
        switch layout {
        case .pages(let first, let second), .table(let first, let second):
            place(subviews[0], first, in: bounds)
            place(subviews[1], second, in: bounds)
        case nil:
            subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
            subviews[1].place(at: bounds.origin, proposal: .zero)
        }
    }

    private func place(_ view: LayoutSubview, _ rect: CGRect, in bounds: CGRect) {
        view.place(at: CGPoint(x: bounds.minX + rect.minX, y: bounds.minY + rect.minY), proposal: ProposedViewSize(rect.size))
    }
}
