import SwiftUI

// Liquid Glass, in one place. Every helper here is the system's glass
// (`glassEffect`, `GlassEffectContainer`, `safeAreaBar` with its scroll edge
// effect), which already follows Reduce Transparency and Increase Contrast.
// No screen writes `glassEffect`, a glass button style or a `Material`; it
// names these, or `tcButton(.floating(…))` and `tcToast()`.
//
// Glass is for what floats over content or is pinned outside it: the chat
// bar, the segment switcher over a transcript, a floating pill, a dock and
// its buttons, a toast. Flat is everything that holds content and scrolls
// with it. Never glass on glass: inside a glass bar a chosen segment or a
// filled control is solid.

extension View {
    /// The view on glass in `shape` (a capsule by default). `tint` colours the
    /// glass for the one thing to do; `interactive` lets it answer touch (it
    /// swells and brightens), for a control that is its own button.
    func tcGlass<S: Shape>(in shape: S = Capsule(), tint: Color? = nil, interactive: Bool = false) -> some View {
        glassEffect(Glass.regular.tint(tint).interactive(interactive), in: shape)
    }

    /// The system's glass button style; `prominent` is `.glassProminent` in the tint.
    func tcGlassButton(prominent: Bool = false) -> some View { modifier(GlassButtonShim(prominent: prominent)) } // shim: goes at the Hold

    /// Names the view inside a `TCGlassContainer` so glass that appears and
    /// leaves morphs into its neighbour instead of fading on its own.
    func tcGlassID<ID: Hashable & Sendable>(_ id: ID, in namespace: Namespace.ID) -> some View {
        glassEffectID(id, in: namespace)
    }

    /// The bar that floats at the screen's bottom edge over scrolling
    /// content: `safeAreaBar`, so the content scrolls under it behind the soft
    /// scroll edge effect and no divider is drawn, with the app's own soft
    /// edge under it (`BottomEdgeFade`) so text passing beneath the glass
    /// never competes with the field. `fade: false` for a bar that draws the
    /// edge itself (the thread's dock, under its chat column only).
    func tcBottomBar<Bar: View>(fade: Bool = true, @ViewBuilder _ bar: () -> Bar) -> some View {
        safeAreaBar(edge: .bottom, spacing: 0) {
            bar().background(alignment: .top) { if fade { BottomEdgeFade() } }
        }
        .scrollEdgeEffectStyle(.soft, for: .bottom)
    }

    /// The navigation bar: the system's, transparent over the content with its
    /// glass buttons and the scroll edge effect under them. `visible` is kept
    /// for its callers; the system's bar needs no ground of ours.
    func tcNavigationBar(visible: Bool = true) -> some View {
        _ = visible
        return self
    }
}

/// `tcGlassButton`'s two forms. The system writes white on the tint; on the
/// near-white primary it is the primary's ink.
private struct GlassButtonShim: ViewModifier {
    let prominent: Bool

    func body(content: Content) -> some View {
        if prominent {
            content.buttonStyle(.glassProminent).foregroundStyle(Tint.primaryInk)
        } else {
            content.buttonStyle(.glass)
        }
    }
}

extension Shape where Self == AnyShape {
    /// A corner concentric with the container it sits in (a sheet, the
    /// screen's own corners) and never tighter than `minimum`.
    static func concentric(minimum: CGFloat) -> AnyShape {
        AnyShape(ConcentricRectangle(corners: .concentric(minimum: .fixed(minimum)), isUniform: true))
    }
}

/// Glass siblings that sit close together blend and morph as one surface.
/// `spacing` is how near two pieces must be to merge.
struct TCGlassContainer<Content: View>: View {
    var spacing: CGFloat = GlassMetrics.mergeSpacing
    @ViewBuilder let content: Content

    var body: some View {
        GlassEffectContainer(spacing: spacing) { content }
    }
}

/// The soft edge under a floating bottom bar: the thin material fading in
/// from nothing 24 pt above the bar, and the background step fading in under
/// it, down to the screen's edge. Content that scrolls beneath blurs and
/// recedes instead of reading through the glass. Under Reduce Transparency
/// the material is the system's opaque one. The thread's dock draws it as
/// its own background (`tcBottomBar(fade: false)`), so it spans the column
/// the dock sits under.
struct BottomEdgeFade: View {
    static let lead: CGFloat = 24
    /// Solid from the bar's top: the soft edge ramps in over `lead` above it
    /// and the bar's own height is backed whole (`DockBacking.solid`: the
    /// dock while its slot takes room, so the slot's words have their own band).
    var solid = false
    @Environment(\.columnGround) private var ground

    var body: some View {
        Group {
            if solid {
                VStack(spacing: 0) {
                    ramp(LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom))
                        .frame(height: Self.lead)
                    ZStack {
                        Rectangle().fill(.ultraThinMaterial)
                        ground.color.opacity(GlassMetrics.fadeGround)
                    }
                }
            } else {
                ramp(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.45)], startPoint: .top, endPoint: .bottom))
            }
        }
        .padding(.top, -Self.lead)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The material under `mask` and the column's ground stepping to 85 % with it.
    private func ramp(_ mask: LinearGradient) -> some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial).mask(mask)
            ground.color.opacity(GlassMetrics.fadeGround).mask(mask)
        }
    }
}

/// The lengths the glass pieces share.
enum GlassMetrics {
    /// Two glass pieces closer than this merge inside a container.
    static let mergeSpacing: CGFloat = 8
    /// How much of the column's ground the soft edge under a bar lays over its material.
    static let fadeGround = 0.85

    /// The More menu's glyph: the bare ellipsis, the toolbar's glass draws the circle.
    static let moreSymbol = "ellipsis"
    static let moreIcon = Icon.ellipsis
}
