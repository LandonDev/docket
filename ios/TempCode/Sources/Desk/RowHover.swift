import SwiftUI
import TempCodeClient

// One row treatment for the iPad (docs/IOS-DESIGN.md "Pointer", "Keyboard"): a row can be pressed, selected, marked by
// the arrow keys and under the pointer at once, and draws one fill of them (`RowFill`: pressed over selected over
// marked over hovered), in the kit's row inset and corner. A row says its states with `deskRow`; the iPad's press
// style (`DeskPress`, Design/Pressable.swift), which alone knows the press, resolves them and draws the one fill. The
// selected step stays the kit's own (`tcRow(.selected)`, a card's style); the keys' mark and the pointer's 5 % fill
// stand aside on a selected row. The hover is the row's own state, never a parent's; the mark is the row's own
// `RowMark`. Off the iPad every adapter returns the view untouched, its arguments never read.

extension View {
    /// A row's states for its one fill: the list's keys' mark by `id`, the pointer's hover, and whether the kit draws
    /// it selected. On the button row (a `.pressable` row): the fill is drawn by its press. The iPad's alone; the id
    /// and the selection are read only there.
    @ViewBuilder
    func deskRow(_ id: @autoclosure () -> some Hashable, selected: @autoclosure () -> Bool = false) -> some View {
        if DeskDevice.pad { modifier(DeskRow(id: AnyHashable(id()), selected: selected())) } else { self }
    }

    /// The same for a card whose own style draws its fill and its selected step (the project card): the one fill drawn
    /// here in the card's own shape, between its fill and its words. A card's press is its style's own step.
    @ViewBuilder
    func deskCardRow(_ id: @autoclosure () -> some Hashable, selected: @autoclosure () -> Bool, in shape: some Shape) -> some View {
        if DeskDevice.pad { modifier(DeskCardRow(id: AnyHashable(id()), selected: selected(), shape: shape)) } else { self }
    }

    /// A glyph-only button's name to the pointer, on the iPad alone (a shared button the Duo also draws keeps its
    /// old behaviour).
    @ViewBuilder
    func deskHelp(_ name: String) -> some View {
        if DeskDevice.pad { help(name) } else { self }
    }
}

private struct DeskRow: ViewModifier {
    let id: AnyHashable
    let selected: Bool
    @Environment(\.listMark) private var list
    @State private var hovered = false

    func body(content: Content) -> some View {
        content
            .id(id)
            // The row's own mark alone is read here, so a move redraws the two rows that changed.
            .environment(\.deskRow, DeskRowState(selected: selected, marked: list?.row(id).on ?? false, hovered: hovered))
            .onHover { over in
                guard over != hovered else { return }
                Motion.withoutAnimation { hovered = over }
            }
    }
}

private struct DeskCardRow<S: Shape>: ViewModifier {
    let id: AnyHashable
    let selected: Bool
    let shape: S
    @Environment(\.listMark) private var list
    @State private var hovered = false

    func body(content: Content) -> some View {
        let fill = RowFill.of(pressed: false, selected: selected, marked: list?.row(id).on ?? false, hovered: hovered)
        content
            .id(id)
            .background {
                if fill == .mark || fill == .hover {
                    shape.fill(fill == .mark ? Surface.groupSelected : Surface.hover)
                }
            }
            .onHover { over in
                guard over != hovered else { return }
                Motion.withoutAnimation { hovered = over }
            }
    }
}
