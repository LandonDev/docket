import SwiftUI
import TempCodeClient

/// Every sheet's presentation in one place (docs/IOS-DESIGN.md "Sheets on
/// the iPhone Duo"). The rule is the client package's `SheetRules.shape`;
/// this is its SwiftUI half: detents, sizing, the radius, the drag
/// indicator and the horizontal-bars opt-in, and inside it the `popover`
/// ground and the root look (inks, tint, spinner), which a presentation
/// does not inherit. No sheet writes a detent, a
/// radius or a sizing itself; it names its kind.
extension EnvironmentValues {
    /// The window's size classes, published once at the root (RootView). A
    /// sheet reads these and never its own, because a form sheet's own
    /// width class is compact on every display.
    @Entry var windowClasses: WindowClasses = .phone
}

extension View {
    /// Shape this sheet's presentation by what it holds. Applied inside the
    /// sheet's body, on its root `NavigationStack`, where the presentation
    /// modifiers used to sit. `fitted` is the measured content height a
    /// confirm passes (its `.fitted` detent); the first value it gets holds
    /// with no spring, and a change under a point is let go.
    func tcSheet(_ kind: SheetKind, fitted height: CGFloat? = nil) -> some View {
        modifier(SheetShapeModifier(kind: kind, fitted: height))
    }
}

private struct SheetShapeModifier: ViewModifier {
    let kind: SheetKind
    let fitted: CGFloat?
    @Environment(\.windowClasses) private var window
    /// The fitted height in use: the caller's first measure lands at once, and only a real change moves it after.
    @State private var height: CGFloat?

    func body(content: Content) -> some View {
        let shape = SheetRules.shape(kind, in: window)
        content
            // A presentation starts its own styles: the root look again, on the popover ground.
            .rootLook()
            .environment(\.columnGround, .popover)
            .presentationBackground(Surface.popover)
            .modifier(HorizontalBars(on: shape.horizontalBars))
            .presentationDetents(detents(shape))
            // A list to pick from scrolls under the finger at medium, never grows the sheet first.
            .presentationContentInteraction(kind == .picker ? .scrolls : .automatic)
            // One adapter type for every sizing: a branch per case would give the
            // sheet a new identity on a fold and drop its draft.
            .presentationSizing(SheetSizingAdapter(sizing: shape.sizing))
            .presentationCornerRadius(Radius.sheet)
            .presentationDragIndicator(shape.dragIndicator ? .visible : .hidden)
            // A sheet up covers the shell's keys, and Escape's Close shuts the front one by its own dismiss
            // (Desk/DeskCommands.swift); nothing off the iPad.
            .deskSheetKeys()
            // A sheet starts its own page: never the measure of the screen it was presented from (iPad only).
            .measureBoundary()
            .onChange(of: fitted, initial: true) { _, new in settle(new) }
            #if DEBUG
            // The Work fold check: a sheet that is up stays up through a fold (`work.sheet`, its kind, `none` once it goes).
            .onAppear { LayoutProbe.note("work.sheet", "\(kind)") }
            .onDisappear { LayoutProbe.note("work.sheet", "none") }
            #endif
    }

    private func detents(_ shape: SheetShape) -> Set<PresentationDetent> {
        Set(shape.detents.map { detent in
            switch detent {
            case .medium: .medium
            case .large: .large
            case .fitted: .height(height ?? fitted ?? SheetShapeModifier.fittedFallback)
            }
        })
    }

    /// A measure that lands while the sheet comes up moves the detent with no spring, so it never bounces; a
    /// sub-point wobble from a relayout is let go.
    private func settle(_ new: CGFloat?) {
        guard let new, abs(new - (height ?? -1)) >= 1 else { return }
        withTransaction(Transaction(animation: nil)) { height = new }
    }

    /// A confirm's height before its content has measured itself.
    static let fittedFallback: CGFloat = 280
}

/// The page measure stops at a sheet (Desk/PageMeasureModifier.swift). A sheet presented from inside a measured screen
/// inherits its environment, the measure, its extra and its scroll-content margins among it; a sheet is a page of its
/// own, so here they are put back: no measure, no extra, the system's own margin. On a phone nothing is installed
/// (`DeskDevice.pad` is fixed for the launch; a phone never sets them). On an iPad it stays mounted through every size.
private extension View {
    @ViewBuilder
    func measureBoundary() -> some View {
        if DeskDevice.pad {
            contentMargins(.horizontal, nil, for: .scrollContent)
                .environment(\.pageMeasure, nil)
                .environment(\.pageMeasureExtra, 0)
        } else {
            self
        }
    }
}

/// The sheet-level opt-in to horizontal bars (iOS 27.1: on the Duo's inner
/// display the system lays a sheet's bars out in a vertical rail unless its
/// content asks otherwise; UIKit's `preferredVerticalBarBehavior` flows up
/// to the nearest presentation, which is the sheet). This is the one place
/// to change if the SDK's sheet-bar API moves. Stable per sheet, never
/// toggled per pose: Apple's rule for the behavior.
private struct HorizontalBars: ViewModifier {
    let on: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if #available(iOS 27.1, *), on {
            content.toolbarVerticalBehavior(.disabled)
        } else {
            content
        }
    }
}

/// `SheetSizing` as the system's `PresentationSizing`, delegating to the
/// concrete sizing of each case.
private struct SheetSizingAdapter: PresentationSizing {
    let sizing: SheetSizing

    func proposedSize(for root: PresentationSizingRoot, context: PresentationSizingContext) -> ProposedViewSize {
        switch sizing {
        case .automatic:
            AutomaticPresentationSizing.automatic.proposedSize(for: root, context: context)
        case .form:
            FormPresentationSizing.form.proposedSize(for: root, context: context)
        case .formFitted:
            FormPresentationSizing.form.fitted(horizontal: false, vertical: true).proposedSize(for: root, context: context)
        case .page:
            PagePresentationSizing.page.proposedSize(for: root, context: context)
        }
    }
}

/// The window's size classes, read once where the root view sits and
/// published as `\.windowClasses` for every sheet under it.
struct WindowClassesPublisher: ViewModifier {
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.verticalSizeClass) private var vertical

    func body(content: Content) -> some View {
        content.environment(\.windowClasses, WindowClasses(horizontal: Self.layoutClass(horizontal), vertical: Self.layoutClass(vertical)))
    }

    /// Unknown counts as compact: the phone's own shape.
    static func layoutClass(_ sizeClass: UserInterfaceSizeClass?) -> LayoutClass {
        sizeClass == .regular ? .regular : .compact
    }
}

extension View {
    /// On the root `TabView`: the window's size classes for every sheet (seam P1-a).
    func publishesWindowClasses() -> some View {
        modifier(WindowClassesPublisher())
    }
}
