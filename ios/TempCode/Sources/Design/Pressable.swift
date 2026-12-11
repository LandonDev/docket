import SwiftUI
import TempCodeClient

/// Press feedback on every row and quiet control, costing nothing at rest.
/// A row (the default) shows the press wash while held: `foreground` at 12 %
/// in the row corner, on at once, let go over 60 ms by its own transition. Inside a `tcRow` the
/// wash reaches 8 pt past the label's sides, so it stands 8 pt in from the
/// screen's edges (`Layout.washInset`); anywhere else it is the button's own
/// bounds. The wash is in the tree only while pressed or letting go. Its hit
/// area, swipe actions and routing are the button's own, unchanged.
/// `.pressable` and `.pressableControl` are this one press. `wash: false`
/// scales to 0.96 instead, and under reduced motion dims. A pointer (a trackpad on the
/// open Duo) gets the system's highlight. The label keeps its own colours.
struct PressableStyle: ButtonStyle {
    /// The row's wash; off for a control that is not a row.
    var wash: Bool
    /// Without the wash: off where the scale would distract (a control inside
    /// a scrolling text block, a glyph in a dense toolbar), and the press dims.
    var scales: Bool

    init(wash: Bool = true, scales: Bool = true) {
        self.wash = wash
        self.scales = scales
    }

    @ViewBuilder
    func makeBody(configuration: Configuration) -> some View {
        // The one branch a style can make: off the iPad, master's press exactly; on it, the row's one fill (`DeskPress`).
        if DeskDevice.pad {
            DeskPress(pressed: configuration.isPressed, wash: wash, scales: scales) { configuration.label }
        } else {
            PressFeedback(pressed: configuration.isPressed, wash: wash, scales: scales) { configuration.label }
        }
    }
}

/// What a row says of itself to the press style (`deskRow`, Desk/RowHover.swift): selected (the kit draws it), marked (the list's keys), hovered.
struct DeskRowState: Equatable {
    var selected = false
    var marked = false
    var hovered = false
}

extension EnvironmentValues {
    /// The row around this button (`deskRow`); nil elsewhere, and on every button inside a row's label.
    @Entry var deskRow: DeskRowState? = nil
}

/// The iPad's press (the Keys piece): `PressFeedback`'s drawing, with the row's one fill resolved here, where the press
/// is known (`RowFill`: pressed over selected over marked over hovered), in the wash's own inset and corner. A row
/// that says its states (`deskRow`) draws its own hover, so the system's highlight stands aside there; the label is
/// handed no row state, so a button inside keeps its highlight and draws no fill of its row's.
private struct DeskPress<Label: View>: View {
    let pressed: Bool
    let wash: Bool
    let scales: Bool
    let label: Label
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.washReachesRow) private var reachesRow
    @Environment(\.deskRow) private var row

    init(pressed: Bool, wash: Bool, scales: Bool, @ViewBuilder label: () -> Label) {
        self.pressed = pressed
        self.wash = wash
        self.scales = scales
        self.label = label()
    }

    var body: some View {
        let scaling = !wash && scales && !reduceMotion
        let fill = wash ? RowFill.of(pressed: pressed, selected: row?.selected ?? false, marked: row?.marked ?? false, hovered: row?.hovered ?? false) : nil
        label
            .environment(\.deskRow, nil)
            .contentShape(Rectangle())
            .background {
                // The mark and the hover: at once, no fade (a key never animates; a pointer's fill never fades).
                if fill == .mark || fill == .hover {
                    RoundedRectangle.corner(Radius.row)
                        .fill(fill == .mark ? Surface.groupSelected : Surface.hover)
                        .padding(.horizontal, reachesRow ? Layout.washInset - Layout.textEdge : 0)
                        .allowsHitTesting(false)
                }
            }
            .background {
                // The press wash, as `PressFeedback` draws it: mounted only while held, and while it lets go.
                if fill == .press {
                    RoundedRectangle.corner(Radius.row)
                        .fill(Surface.press)
                        .padding(.horizontal, reachesRow ? Layout.washInset - Layout.textEdge : 0)
                        .transition(.pressWash)
                        .allowsHitTesting(false)
                }
            }
            .modifier(PressMove(pressed: pressed, scaling: scaling, dims: !wash && !scaling))
            .hoverEffect(.highlight, isEnabled: row == nil)
    }
}

extension ButtonStyle where Self == PressableStyle {
    /// The press for every row and quiet control: the wash, in the row's
    /// reach inside a `tcRow`, in the button's own bounds elsewhere.
    static var pressable: PressableStyle { PressableStyle() }
    /// The same press as `.pressable` (taste round 1): once the wash took the
    /// button's own bounds off a row there was nothing left to choose.
    /// Solid buttons scale through `tcButton`; `PressableStyle(wash: false)`
    /// still asks for the scale where a caller wants it.
    static var pressableControl: PressableStyle { PressableStyle() }
    /// A control that must not move or wash: a dim only.
    static var pressableStatic: PressableStyle { PressableStyle(wash: false, scales: false) }
}

extension EnvironmentValues {
    /// Set by `tcRow`: a pressed wash inside reaches the row's 8 pt inset.
    @Entry var washReachesRow = false
}

/// The press as a view of its own, so the look gallery can draw it held.
struct PressFeedback<Label: View>: View {
    let pressed: Bool
    let wash: Bool
    let scales: Bool
    let label: Label
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.washReachesRow) private var reachesRow

    init(pressed: Bool, wash: Bool = true, scales: Bool = true, @ViewBuilder label: () -> Label) {
        self.pressed = pressed
        self.wash = wash
        self.scales = scales
        self.label = label()
    }

    var body: some View {
        let scaling = !wash && scales && !reduceMotion
        label
            .contentShape(Rectangle())
            .background {
                // Mounted only while held, and while it lets go.
                if wash && pressed {
                    RoundedRectangle.corner(Radius.row)
                        .fill(Surface.press)
                        .padding(.horizontal, reachesRow ? Layout.washInset - Layout.textEdge : 0)
                        .transition(.pressWash)
                        .allowsHitTesting(false)
                }
            }
            .modifier(PressMove(pressed: pressed, scaling: scaling, dims: !wash && !scaling))
            .hoverEffect(.highlight)
    }
}

extension AnyTransition {
    /// The press wash: on at once, let go over 60 ms by its own transition. Nothing wraps the label in the press's
    /// animation, so a change the button's action makes on release (a chevron turning, a fold opening) runs on its
    /// own animation.
    static var pressWash: AnyTransition {
        .asymmetric(insertion: .identity, removal: .opacity.animation(Motion.washRelease))
    }
}

/// The press's scale or dim, animated alone: `animation(_:body:)` reaches these two effects and never the label.
struct PressMove: ViewModifier {
    let pressed: Bool
    let scaling: Bool
    let dims: Bool

    /// A washed press neither scales nor dims: its label is passed through bare, so a list's rows carry no
    /// animation over a scale of one.
    @ViewBuilder func body(content: Content) -> some View {
        if scaling || dims {
            content.animation(Motion.press) {
                $0.scaleEffect(pressed && scaling ? Motion.pressScale : 1)
                    .opacity(pressed && dims ? Motion.pressDim : 1)
            }
        } else {
            content
        }
    }
}

/// A small action inside a row (Retry, Pair again, Continue): the kit's small
/// button (`tcButton(_, size: .small)`), secondary, or primary when it is the
/// one thing to do (a `tint`; `Tint.destructive` makes it the destructive
/// chip). Its words never wrap; its touch reaches 44 pt.
struct PillButton: View {
    let title: String
    var icon: Icon?
    var tint: Color?
    let action: () -> Void

    init(_ title: String, icon: Icon? = nil, tint: Color? = nil, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.tint = tint
        self.action = action
    }


    var body: some View {
        Button(action: action) {
            HStack(spacing: ButtonMetrics.glyphGap) {
                if let icon {
                    Glyph(icon, size: .small)
                }
                Text(title)
                    .lineLimit(1)
            }
            // Never wraps: beside a row's text that holds layout priority it was squeezed to a letter a line.
            .fixedSize(horizontal: true, vertical: false)
        }
        .tcButton(kind, size: .small)
    }

    private var kind: TCButtonKind {
        guard let tint else { return .secondary }
        return tint == Tint.destructive ? .destructive : .primary
    }
}

/// A control that fills its width: the action at the foot of a card or a
/// form. Secondary, or the primary when `prominent` (the destructive chip
/// when also `danger`). Busy, the words give their place to a spinner on a
/// cross-fade and the button keeps its size. `corner` replaces the ladder's
/// corner where a card's foot asks for its own.
struct WideButton: View {
    let title: String
    var icon: Icon?
    var prominent = false
    var busy = false
    var corner: CGFloat?
    /// A prominent button whose act cannot be undone: the destructive chip.
    var danger = false
    let action: () -> Void

    init(_ title: String, icon: Icon? = nil, prominent: Bool = false, busy: Bool = false, corner: CGFloat? = nil, danger: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.prominent = prominent
        self.busy = busy
        self.corner = corner
        self.danger = danger
        self.action = action
    }


    var body: some View {
        Button(action: action) {
            ZStack {
                HStack(spacing: ButtonMetrics.glyphGap) {
                    if let icon {
                        Glyph(icon)
                    }
                    Text(title)
                }
                .opacity(busy ? 0 : 1)
                if busy {
                    ProgressView()
                        .controlSize(.small)
                }
            }
        }
        .tcButton(prominent ? (danger ? .destructive : .primary) : .secondary, fill: true, corner: corner)
        .animation(Motion.crossFade, value: busy)
        .accessibilityLabel(title)
    }
}

extension View {
    /// The touch reaches `top` above and `bottom` below the control while it
    /// lays out at its own height: a small control's hit grows toward 44 pt
    /// without moving anything around it.
    func touchOutset(top: CGFloat, bottom: CGFloat) -> some View {
        padding(.top, top)
            .padding(.bottom, bottom)
            .contentShape(Rectangle())
            .padding(.top, -top)
            .padding(.bottom, -bottom)
    }

    /// The same outset above and below.
    func touchOutset(_ outset: CGFloat) -> some View {
        touchOutset(top: outset, bottom: outset)
    }
}
