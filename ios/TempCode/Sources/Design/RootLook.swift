import SwiftUI
import TempCodeClient
import UIKit

extension View {
    /// What a root sets once for everything under it (the app's `RootView`,
    /// the share extension's sheet): the three inks as SwiftUI's primary,
    /// secondary and tertiary styles, so a `.secondary` lands on muted and a
    /// `.tertiary` on faint; the neutral tint; and the desktop's spinner as
    /// every indeterminate `ProgressView`; symbols stay monochrome, as they
    /// were. Text input takes the accent for its caret and selection
    /// (`Caret.accent`). A presentation starts its own styles: what it
    /// presents sets the root look again.
    ///
    /// The inks are `InkStyle`s, not plain colours: a concrete style set here
    /// reaches every system button (a bar's Save, Post or Send, a text button,
    /// a menu's row) and replaces the tint those buttons dim when disabled, so
    /// a button that could not act drew in full `foreground` (taste round 3).
    /// Each ink resolves to itself at half strength wherever the environment
    /// says its control is disabled: the standard's disabled step.
    ///
    /// In the app it also mounts the one `ThreadRowActionHost` for the rows under it.
    func rootLook() -> some View {
        #if TC_SHARE_EXTENSION
        inked()
        #else
        inked().threadRowActionHost()
        #endif
    }

    private func inked() -> some View {
        foregroundStyle(InkStyle(Ink.foreground), InkStyle(Ink.muted), InkStyle(Ink.faint))
            // Three styles would turn every symbol to palette rendering, which the system's bars draw dark in dark.
            .symbolRenderingMode(.monochrome)
            .tint(Tint.primary)
            .progressViewStyle(SpinnerStyle())
            .toggleStyle(NeutralSwitchStyle())
    }
}

/// One of the three inks as a style that dims where its control cannot act:
/// itself, or itself at the disabled step (`ButtonMetrics.disabled`, the
/// desktop's 50 %) when the environment's `isEnabled` is false (a `.disabled`
/// button and everything in it). Resolved per use, so it costs a colour.
nonisolated struct InkStyle: ShapeStyle {
    let ink: Color
    /// The disabled step, `ButtonMetrics.disabled`'s value, readable off the main actor where styles resolve.
    static let disabled = 0.5

    init(_ ink: Color) {
        self.ink = ink
    }

    func resolve(in environment: EnvironmentValues) -> Color {
        environment.isEnabled ? ink : ink.opacity(Self.disabled)
    }
}

/// The system's switch, its thumb, drag and VoiceOver kept, tinted neutral:
/// `primary` in light, muted ink in dark, where the white thumb must still
/// show on the track.
struct NeutralSwitchStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Toggle(configuration).toggleStyle(.switch).tint(Tint.switchOn)
    }
}

/// A caret and a selection in the accent, in every text field and text view
/// the app or the share extension makes: UIKit's appearance proxy, set once
/// before the first window, so a field needs no tint of its own.
enum Caret {
    static func accent() {
        // The bar's own title in the title recipe, set in the same once-before-the-first-window place.
        BarTitle.apply()
        // The tab bar's chosen tab, in the same place.
        TabBarLook.apply()
        let accent = UIColor(token: TokenValues.accent)
        UITextField.appearance().tintColor = accent
        UITextView.appearance().tintColor = accent
        UISearchTextField.appearance().tintColor = accent
    }
}

/// The desktop's spinner (components/ui/spinner.tsx) as the root's
/// `ProgressViewStyle`. It draws the indeterminate form alone; a determinate
/// `ProgressView(value:)` keeps the system's bar in the tint. VoiceOver reads
/// it as the system's progress indicator.
struct SpinnerStyle: ProgressViewStyle {
    func makeBody(configuration: Configuration) -> some View {
        if configuration.fractionCompleted == nil {
            SpinnerBody(configuration: configuration)
        } else {
            ProgressView(configuration).progressViewStyle(.linear)
        }
    }
}

private struct SpinnerBody: View {
    let configuration: ProgressViewStyleConfiguration
    @Environment(\.controlSize) private var controlSize
    /// The spinner grows with the text like every other mark (a status mark's scaled column): at the
    /// largest size the mini spinner beside a title stayed half the size of its neighbours (council 1).
    @ScaledMetric(relativeTo: .subheadline) private var scale: CGFloat = 1

    var body: some View {
        VStack(spacing: Spinner.labelGap) {
            Spinner(side: Spinner.side(controlSize) * scale)
            if let label = configuration.label {
                label.foregroundStyle(.secondary)
            }
        }
        .accessibilityRepresentation {
            ProgressView(configuration).progressViewStyle(.circular)
        }
    }
}

/// A 72 % arc of an r = 9 circle on a 24 grid, stroke 2 with round caps, in
/// the tint, one turn in 0.9 s, linear. Core Animation turns it, on the
/// media clock, so every spinner on screen is in the same phase and the main
/// thread does no work per frame; it stops when it leaves the window.
struct Spinner: View {
    let side: CGFloat

    /// The box at each control size: the system spinner's, so nothing moves.
    static func side(_ size: ControlSize) -> CGFloat {
        switch size {
        case .mini, .small: 14
        case .regular: 20
        case .large, .extraLarge: 37
        @unknown default: 20
        }
    }

    /// Between the arc and a label under it.
    static let labelGap: CGFloat = 8

    var body: some View {
        SpinnerArc()
            .frame(width: side, height: side)
            .accessibilityHidden(true)
    }
}

private struct SpinnerArc: UIViewRepresentable {
    func makeUIView(context: Context) -> SpinnerView { SpinnerView() }
    func updateUIView(_ view: SpinnerView, context: Context) {}
}

final class SpinnerView: UIView {
    private let arc = CAShapeLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        arc.fillColor = nil
        arc.lineCap = .round
        arc.strokeEnd = 0.72
        layer.addSublayer(arc)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) { (view: SpinnerView, _) in
            view.paint()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side = min(bounds.width, bounds.height)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arc.bounds = CGRect(x: 0, y: 0, width: side, height: side)
        arc.position = CGPoint(x: bounds.midX, y: bounds.midY)
        arc.lineWidth = side * 2 / 24
        arc.path = UIBezierPath(ovalIn: arc.bounds.insetBy(dx: side * 3 / 24, dy: side * 3 / 24)).cgPath
        CATransaction.commit()
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        paint()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        paint()
        if window == nil {
            arc.removeAnimation(forKey: Self.turn)
        } else if arc.animation(forKey: Self.turn) == nil {
            arc.add(Self.turning(), forKey: Self.turn)
        }
    }

    private func paint() {
        arc.strokeColor = tintColor.resolvedColor(with: traitCollection).cgColor
    }

    private static let turn = "turn"

    /// One turn, started where the media clock says, so spinners added at
    /// different times still turn together.
    private static func turning() -> CABasicAnimation {
        let period = MotionValues.spinnerTurn
        let turn = CABasicAnimation(keyPath: "transform.rotation.z")
        turn.fromValue = 0
        turn.toValue = 2 * Double.pi
        turn.duration = period
        turn.repeatCount = .infinity
        turn.timeOffset = CACurrentMediaTime().truncatingRemainder(dividingBy: period)
        turn.isRemovedOnCompletion = false
        return turn
    }
}
