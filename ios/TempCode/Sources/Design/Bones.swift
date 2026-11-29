import SwiftUI
import TempCodeClient
import UIKit

/// Content on its way with nothing cached to show (docs/IOS-DESIGN.md
/// "Visual system", rule 9): the screen's real rows laid out from a sample,
/// each line of text a bar from its cap height to its baseline in
/// `skeleton` (`textStep` draws it), each glyph a block (`Glyph`), anything
/// else the system's placeholder. Held back 150 ms, so a fast answer shows
/// none, holding its place meanwhile; then the rows land top-down over
/// 320 ms, at once under Reduce Motion. One sweep in `skeleton-sheen`,
/// leaning 20°, crosses the region: one Core Animation gradient, never a
/// `TimelineView` or a timer, still under Reduce Motion, stopped off screen,
/// in the background and after 20 s. VoiceOver reads the region once, as
/// "Loading" or `label`.
///
///     Bones { ForEach(0..<6, id: \.self) { _ in ThreadRow(row: .sample) } }
///     Bones.block(height: 120)
///
/// Its rows stack with no spacing; `inset` pads each from the sides as a
/// list's row insets would. A list's sample rows go inside ONE `Bones` (one
/// region, one sweep, one "Loading", rows landing top-down); a `Bones` per row
/// lands each as the first. A sample row draws no spinner: feed it an idle status.
struct Bones: View {
    private let content: AnyView
    private let label: String?
    private let inset: CGFloat
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduced

    /// `label: nil` hides the region from VoiceOver: a screen with several regions reads "Loading" once.
    init<Content: View>(label: String? = "Loading", inset: CGFloat = 0, @ViewBuilder content: () -> Content) {
        self.label = label
        self.inset = inset
        self.content = AnyView(content())
    }

    /// A picture, a diff or a card with no sample: one block of its height.
    static func block(height: CGFloat, label: String? = "Loading") -> Bones {
        Bones(label: label) { BoneBlock(height: height) }
    }

    var body: some View {
        rows(.bones)
            .overlay {
                if shown && !reduced {
                    BoneSweep().mask { rows(.mask) }
                }
            }
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label ?? "")
            .accessibilityHidden(label == nil)
            .task {
                try? await Task.sleep(for: Motion.bonesHold)
                shown = true
            }
    }

    private func rows(_ layer: BoneLayer) -> some View {
        Group(subviews: content) { subviews in
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(subviews.enumerated()), id: \.offset) { index, row in
                    row
                        .padding(.horizontal, inset)
                        .redacted(reason: .placeholder)
                        // A glyph's placeholder keeps its tint (a type glyph's blue): bones are neutral, like the bars.
                        .saturation(0)
                        .opacity(shown ? 1 : 0)
                        .animation(
                            reduced ? nil : Motion.boneLand.delay(MotionValues.boneLanding(index: index, count: subviews.count, reduced: reduced)),
                            value: shown
                        )
                }
            }
        }
        .environment(\.boneLayer, layer)
    }
}

/// A bone with no sample: a block at the block corner, as wide as it may be.
struct BoneBlock: View {
    let height: CGFloat
    @Environment(\.boneLayer) private var bone

    var body: some View {
        RoundedRectangle.corner(Radius.block)
            .fill(bone == .mask ? Color.black : Bone.fill)
            .frame(maxWidth: .infinity)
            .frame(height: height)
    }
}

/// The sweep, masked to the bones by `Bones`.
private struct BoneSweep: UIViewRepresentable {
    func makeUIView(context: Context) -> BoneSweepView { BoneSweepView() }
    func updateUIView(_ view: BoneSweepView, context: Context) {}
}

/// One gradient band in `skeleton-sheen`, leaning `MotionValues.bonesLean`,
/// crossing the view once per `MotionValues.bonesSweep` on the media clock
/// (so every region sweeps in step), for at most `bonesSweepCap` of its life.
final class BoneSweepView: UIView {
    private let band = CAGradientLayer()
    /// When this region's bones first swept; the cap counts from here.
    private var began: CFTimeInterval?
    private var laidOut: CGSize = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        band.startPoint = CGPoint(x: 0, y: 0.5)
        band.endPoint = CGPoint(x: 1, y: 0.5)
        band.locations = [0, 0.5, 1]
        layer.addSublayer(band)
        paint()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) { (view: BoneSweepView, _) in
            view.paint()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(stop), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(start), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private var bandWidth: CGFloat { max(bounds.width * Bone.bandShare, Bone.bandLeast) }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != laidOut else { return }
        laidOut = bounds.size
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let lean = MotionValues.bonesLean * .pi / 180
        band.bounds = CGRect(x: 0, y: 0, width: bandWidth, height: hypot(bounds.width, bounds.height) * Bone.bandReach)
        band.setAffineTransform(CGAffineTransform(rotationAngle: lean))
        // At rest the band waits past the leading edge: once the sweep stops, nothing shows.
        band.position = CGPoint(x: -bandWidth, y: bounds.midY)
        CATransaction.commit()
        start()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() } else { start() }
    }

    private func paint() {
        let sheen = UIColor(token: TokenValues.skeletonSheen).resolvedColor(with: traitCollection)
        band.colors = [sheen.withAlphaComponent(0).cgColor, sheen.cgColor, sheen.withAlphaComponent(0).cgColor]
    }

    private static let sweep = "sweep"

    @objc private func start() {
        guard window != nil, bounds.width > 0, !UIAccessibility.isReduceMotionEnabled else { return }
        let now = CACurrentMediaTime()
        let began = self.began ?? now
        self.began = began
        let left = MotionValues.sweepLeft(elapsed: now - began)
        guard left > 0 else { return stop() }
        let period = MotionValues.bonesSweep
        let move = CABasicAnimation(keyPath: "position.x")
        move.fromValue = -bandWidth
        move.toValue = bounds.width + bandWidth
        move.duration = period
        move.repeatDuration = left
        move.timeOffset = now.truncatingRemainder(dividingBy: period)
        band.add(move, forKey: Self.sweep)
    }

    @objc private func stop() {
        band.removeAnimation(forKey: Self.sweep)
    }
}
