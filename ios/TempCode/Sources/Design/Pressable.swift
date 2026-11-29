import SwiftUI

/// Press feedback on every row and quiet control, costing nothing at rest.
/// A row (the default) shows the press wash while held: `foreground` at 12 %
/// in the row corner, on at once, let go over 60 ms. Inside a `tcRow` the
/// wash reaches 8 pt past the label's sides, so it stands 8 pt in from the
/// screen's edges (`Layout.washInset`); anywhere else it is the button's own
/// bounds. The wash is in the tree only while pressed or letting go. Its hit
/// area, swipe actions and routing are the button's own, unchanged. A
/// control that is not a row (`wash: false`, `.pressableControl`) scales to
/// 0.96 instead, and under reduced motion dims. A pointer (a trackpad on the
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

    func makeBody(configuration: Configuration) -> some View {
        PressFeedback(pressed: configuration.isPressed, wash: wash, scales: scales) { configuration.label }
    }
}

extension ButtonStyle where Self == PressableStyle {
    /// A row's press: the wash.
    static var pressable: PressableStyle { PressableStyle() }
    /// A control that is not a row: the scale, a dim under reduced motion.
    static var pressableControl: PressableStyle { PressableStyle(wash: false) }
    /// A control that must not move: a dim only.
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
                        .transition(.asymmetric(insertion: .identity, removal: .opacity))
                        .allowsHitTesting(false)
                }
            }
            .scaleEffect(pressed && scaling ? Motion.pressScale : 1)
            .opacity(pressed && !wash && !scaling ? Motion.pressDim : 1)
            // One animation: the wash letting go, or the scale.
            .animation(wash ? Motion.washRelease : Motion.press, value: pressed)
            .hoverEffect(.highlight)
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

    init(_ title: String, systemImage: String?, tint: Color? = nil, action: @escaping () -> Void) { self.init(title, icon: systemImage.map { Icon(named: $0) }, tint: tint, action: action) } // shim: goes at the Hold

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

    init(_ title: String, systemImage: String?, prominent: Bool = false, busy: Bool = false, corner: CGFloat? = nil, danger: Bool = false, action: @escaping () -> Void) { self.init(title, icon: systemImage.map { Icon(named: $0) }, prominent: prominent, busy: busy, corner: corner, danger: danger, action: action) } // shim: goes at the Hold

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
