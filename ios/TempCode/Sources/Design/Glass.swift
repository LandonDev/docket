import SwiftUI
import TempCodeClient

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

    /// A bar control's chosen state (a filter on, a view chosen): a disc of
    /// `foreground` at 12 % behind its glyph, solid (never glass on glass).
    /// The screen's title names the view too.
    func tcChosen(_ chosen: Bool) -> some View {
        background {
            if chosen {
                Circle()
                    .fill(Surface.press)
                    .frame(width: ButtonMetrics.chosenDisc, height: ButtonMetrics.chosenDisc)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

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
    ///
    /// On an iPad the bar sits in `DeskMeasuredBar` (a page's measure caps it in the desk); a phone and the Duo get
    /// master's bar with nothing between the content and the fade (`DeskDevice.pad` is fixed for the launch).
    @ViewBuilder
    func tcBottomBar<Bar: View>(fade: Bool = true, @ViewBuilder _ bar: () -> Bar) -> some View {
        if DeskDevice.pad {
            safeAreaBar(edge: .bottom, spacing: 0) {
                DeskMeasuredBar { bar() }.background(alignment: .top) { if fade { BottomEdgeFade() } }
            }
            .scrollEdgeEffectStyle(.soft, for: .bottom)
        } else {
            safeAreaBar(edge: .bottom, spacing: 0) {
                bar().background(alignment: .top) { if fade { BottomEdgeFade() } }
            }
            .scrollEdgeEffectStyle(.soft, for: .bottom)
        }
    }

    /// The navigation bar: the system's, transparent over the content with its
    /// glass buttons and the scroll edge effect under them. `visible` is kept
    /// for its callers; the system's bar needs no ground of ours.
    func tcNavigationBar(visible: Bool = true) -> some View {
        _ = visible
        return self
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
extension EnvironmentValues {
    /// The iPad's alone: how far a bottom bar's fade reaches past each side of the box it backs, so a dock capped to a
    /// measure keeps its ground and its fade across the whole column and only its content is capped (the thread's
    /// dock under a centred chat). 0 everywhere else.
    @Entry var bottomFadeReach: CGFloat = 0
}

struct BottomEdgeFade: View {
    static let lead: CGFloat = 24
    /// Solid from the bar's top: the soft edge ramps in over `lead` above it
    /// and the bar's own height is backed whole (`DockBacking.solid`: the
    /// dock while its slot takes room, so the slot's words have their own band).
    var solid = false
    @Environment(\.columnGround) private var ground
    @Environment(\.bottomFadeReach) private var reach

    var body: some View {
        // One material and one mask, mounted once whatever `solid` is: the material is a backdrop that samples and
        // blurs the moving transcript every frame, so it is never stacked, and the ground lays over it inside the
        // same mask. A flip of `solid` (each turn's start and end) changes only the mask's two shapes' opacities,
        // so the backdrop layer is never built again mid-spring and never flashes unblurred.
        ZStack {
            Rectangle().fill(.ultraThinMaterial)
            ground.color.opacity(GlassMetrics.fadeGround)
        }
        .mask { shape }
        // On an iPad the band spans the column past a capped dock's sides (`bottomFadeReach`); a phone's is master's.
        .padOnly { $0.padding(.horizontal, -reach) }
        .padding(.top, -Self.lead)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The edge's alpha: a ramp to 45 % of the height for a floating bar, or a `lead` ramp over a band backed whole
    /// for a solid one. Both stay mounted; only their opacities change.
    private var shape: some View {
        ZStack {
            LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.45)], startPoint: .top, endPoint: .bottom)
                .opacity(solid ? 0 : 1)
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                    .frame(height: Self.lead)
                Color.black
            }
            .opacity(solid ? 1 : 0)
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

/// A bottom bar under a page's measure (`.pageMeasure(_:)`, Desk/PageMeasureModifier.swift), an iPad's alone: in the
/// desk it is drawn at the measure's column and edges, centred, so its box's edges are the column's; its ground still
/// spans the screen. The two frames stay mounted through every size, so the dock (the composer among them) keeps its
/// identity across 1,000 pt; off the desk both are unconstrained flexible frames, which propose to the bar exactly
/// what they were proposed and take the bar's own size, so the bar is laid out as it was.
#if TC_SHARE_EXTENSION
/// The share sheet (Save to Docket) is its own root, never a page of the desk: its bar is the bar.
private struct DeskMeasuredBar<Bar: View>: View {
    @ViewBuilder let bar: Bar

    var body: some View { bar }
}
#else
private struct DeskMeasuredBar<Bar: View>: View {
    @Environment(\.pageMeasure) private var measure
    @Environment(\.shellFrame) private var frame
    @ViewBuilder let bar: Bar

    var body: some View {
        let cap = PageMeasureInsets.barCap(measure, frame: frame)
        #if DEBUG
        // Captured as values: the geometry transform is @Sendable and reads nothing off the desk.
        let space = "tc.bottomBar"
        let measured = cap != nil
        #endif
        bar
            .frame(maxWidth: cap)
            #if DEBUG
            .onGeometryChange(for: ClosedRange<CGFloat>.self) { proxy in
                guard measured else { return 0...0 }
                let box = proxy.frame(in: .named(space))
                return box.minX...box.maxX
            } action: { edges in
                guard measured else { return }
                LayoutProbe.note("dock.left", String(Int(edges.lowerBound.rounded())))
                LayoutProbe.note("dock.right", String(Int(edges.upperBound.rounded())))
            }
            #endif
            .frame(maxWidth: cap == nil ? nil : .infinity)
            #if DEBUG
            .coordinateSpace(.named(space))
            #endif
    }
}
#endif
