import SwiftUI

/// A button of ours, by kind (docs/IOS-DESIGN.md "Visual system", rule 6).
/// Flat in content: the desktop's raised button, solid, with its 1 pt lip,
/// a hairline edge and the press scale (`primary`, `secondary`,
/// `destructive`), or plain words with the press wash (`ghost`). Glass where
/// it floats: pinned at a foot, in a dock, over content (`floating`).
enum TCButtonKind: Hashable, Sendable {
    case primary
    case secondary
    case destructive
    case ghost
    case floating(TCFloating)
}

/// A floating button's glass: the one primary (`.glassProminent`'s look in
/// `primary`), plain glass, or plain glass with destructive words (the one
/// destructive act at a foot, quiet: never a red fill).
enum TCFloating: Hashable, Sendable {
    case primary
    case plain
    case destructive
}

/// The phone's button ladder: 44 pt at the field corner, 32 pt at the row
/// corner (its touch still 44 pt).
enum TCButtonSize: Hashable, Sendable {
    case regular
    case small
}

extension View {
    /// This button drawn as `kind` at `size`; `fill` takes its container's full
    /// width. The shape is set on the button itself (a sheet resets an
    /// inherited one). `corner` replaces the ladder's corner where a container
    /// asks for its own.
    func tcButton(_ kind: TCButtonKind, size: TCButtonSize = .regular, fill: Bool = false, corner: CGFloat? = nil) -> some View {
        buttonStyle(TCButtonStyle(kind: kind, size: size, fill: fill, corner: corner))
    }

    /// A toast or an undo capsule's shape and glass: the field corner. The
    /// caller brings its padding and its 44 pt height (`ButtonMetrics.toast`,
    /// `toastPadding`); it holds one line and at most one action, a
    /// `tcButton(.ghost, size: .small)`.
    func tcToast() -> some View {
        tcGlass(in: RoundedRectangle.corner(Radius.field))
    }
}

struct TCButtonStyle: ButtonStyle {
    let kind: TCButtonKind
    var size: TCButtonSize = .regular
    var fill = false
    var corner: CGFloat?

    func makeBody(configuration: Configuration) -> some View {
        TCButtonBody(kind: kind, size: size, fill: fill, corner: corner, pressed: configuration.isPressed) { configuration.label }
    }
}

/// A button's drawing as a view of its own, so the look gallery can draw
/// every kind at rest, held and disabled.
struct TCButtonBody<Label: View>: View {
    let kind: TCButtonKind
    let size: TCButtonSize
    let fill: Bool
    let corner: CGFloat?
    let pressed: Bool
    let label: Label
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var scale
    /// Set by `TCButtonRow` when it stacks its buttons: each takes the full width.
    @Environment(\.buttonRowStacked) private var rowFill

    init(kind: TCButtonKind, size: TCButtonSize = .regular, fill: Bool = false, corner: CGFloat? = nil, pressed: Bool = false, @ViewBuilder label: () -> Label) {
        self.kind = kind
        self.size = size
        self.fill = fill
        self.corner = corner
        self.pressed = pressed
        self.label = label()
    }

    var body: some View {
        switch kind {
        case .primary, .secondary, .destructive:
            chip
        case .ghost:
            ghost
        case .floating(let glass):
            floating(glass)
        }
    }

    private var radius: CGFloat { corner ?? (size == .regular ? Radius.field : Radius.row) }
    private var shape: RoundedRectangle { RoundedRectangle.corner(radius) }
    private var height: CGFloat { size == .regular ? ButtonMetrics.regular : ButtonMetrics.small }
    private var padding: CGFloat { size == .regular ? ButtonMetrics.regularPadding : ButtonMetrics.smallPadding }
    /// Medium words in content; semibold on glass, which reads lighter.
    private func font(_ weight: Font.Weight) -> Font { size == .regular ? .subheadline.weight(weight) : .footnote.weight(weight) }
    /// A small button's touch reaches 44 pt; a regular one is 44 pt already.
    private var outset: CGFloat { size == .small ? ButtonMetrics.smallOutset : 0 }
    /// What the touch hits: the button's own shape, as wide as it draws (the whole width with `fill`),
    /// reaching `outset` above and below, inside the button itself so no stack around it can clip it.
    private var hit: HitShape { HitShape(radius: radius, outset: outset) }

    private func laidOut(_ ink: Color, weight: Font.Weight = .medium) -> some View {
        // One line when it fits; else the words wrap between words and grow the button (a minimum height,
        // never a fixed one), and never shrink. A word too long for any line is the row's to give room
        // (`TCButtonRow` stacks its buttons at full width first).
        ViewThatFits(in: .horizontal) {
            label.lineLimit(1).fixedSize(horizontal: true, vertical: false)
            label
        }
            .font(font(weight))
            .multilineTextAlignment(.center)
            .padding(.horizontal, padding)
            // The words keep their pad above and below as they grow (at an accessibility size the chip had
            // ~3 pt over the words: council 1); at the default size the minimum height still decides.
            .padding(.vertical, size == .regular ? ButtonMetrics.regularVertical : ButtonMetrics.smallVertical)
            .frame(minHeight: height)
            .frame(maxWidth: fill || rowFill ? .infinity : nil)
            .foregroundStyle(ink)
            // A spinner in the button (busy) turns in the words' ink.
            .tint(ink)
    }

    private var chip: some View {
        let (ground, ink, lip, edge) = chipColours
        return laidOut(ink)
            .background(ground, in: shape)
            .overlay {
                // The lip: a 1 pt line of light along the top inside edge, cut by the corners.
                VStack(spacing: 0) {
                    lip.frame(height: ButtonMetrics.lip)
                    Spacer(minLength: 0)
                }
                .clipShape(shape)
                .allowsHitTesting(false)
            }
            .overlay { shape.strokeBorder(edge, lineWidth: 1 / scale).allowsHitTesting(false) }
            .contentShape(hit)
            .scaleEffect(pressed && !reduceMotion ? Motion.pressScale : 1)
            .opacity(enabled ? (pressed && reduceMotion ? Motion.pressDim : 1) : ButtonMetrics.disabled)
            .animation(Motion.press, value: pressed)
    }

    private var chipColours: (Color, Color, Color, Color) {
        switch kind {
        case .destructive: (Tint.destructive, Tint.onDestructive, Raise.destructiveLip, Raise.destructiveEdge)
        case .secondary: (Surface.secondary, Ink.foreground, Raise.secondaryLip, Raise.secondaryEdge)
        default: (Tint.primary, Tint.primaryInk, Raise.primaryLip, Raise.primaryEdge)
        }
    }

    private var ghost: some View {
        laidOut(Ink.foreground)
            .background {
                // Mounted only while held, and while it lets go.
                if pressed {
                    shape.fill(Surface.press)
                        .transition(.asymmetric(insertion: .identity, removal: .opacity))
                        .allowsHitTesting(false)
                }
            }
            .contentShape(hit)
            .opacity(enabled ? 1 : ButtonMetrics.disabled)
            .animation(Motion.washRelease, value: pressed)
    }

    private func floating(_ glass: TCFloating) -> some View {
        let ink: Color = switch glass {
        case .primary: Tint.primaryInk
        case .plain: Ink.foreground
        // The one destructive act at a foot is quiet: plain glass like its neighbours, its words in red
        // (taste round 3; the desktop's Outbox draws Discard as plain words). Send stays the one primary.
        case .destructive: Tint.destructiveText
        }
        let tint: Color? = switch glass {
        case .primary: Tint.primary
        case .plain, .destructive: nil
        }
        // Interactive glass answers the touch itself (it swells and brightens): no scale of ours on top.
        // Disabled dims the words, never the glass: opacity on glass takes a compositing pass and can draw it flat.
        return laidOut(ink, weight: .semibold)
            .opacity(enabled ? 1 : ButtonMetrics.disabled)
            .contentShape(hit)
            .tcGlass(in: shape, tint: tint, interactive: true)
    }
}

/// A rounded rectangle that reaches `outset` past the top and bottom of the
/// view it shapes: a small control's touch grows to 44 pt while it draws at
/// its own height.
nonisolated struct HitShape: Shape {
    let radius: CGFloat
    let outset: CGFloat

    func path(in rect: CGRect) -> Path {
        Path(roundedRect: rect.insetBy(dx: 0, dy: -outset), cornerRadius: radius, style: .continuous)
    }
}

extension EnvironmentValues {
    @Entry var buttonRowStacked = false
}

/// Buttons that sit side by side (Allow and Deny, Cancel and Delete): in a
/// row while they fit on one line each, else stacked one a line at the full
/// width, and always stacked at an accessibility text size, so no word is
/// ever cut. The order is the caller's in both.
///
///     TCButtonRow { Button("Deny") { … }.tcButton(.secondary); Button("Allow") { … }.tcButton(.primary) }
struct TCButtonRow<Content: View>: View {
    var spacing: CGFloat = Layout.rowGap
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var typeSize

    init(spacing: CGFloat = Layout.rowGap, @ViewBuilder content: () -> Content) {
        self.spacing = spacing
        self.content = content()
    }

    var body: some View {
        if typeSize.isAccessibilitySize {
            stacked
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: spacing) { content }
                stacked
            }
        }
    }

    private var stacked: some View {
        VStack(spacing: spacing) { content }
            .frame(maxWidth: .infinity)
            .environment(\.buttonRowStacked, true)
    }
}
