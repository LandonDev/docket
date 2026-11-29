import SwiftUI
import TempCodeClient
import UIKit

// The diff screen's measurements and colors. The model and its parsers are
// the client package's `DiffDocument`; this file keeps what needs UIKit.

/// The measurements one Dynamic Type size gives the diff: the mono step
/// (`footnote`, one below the `subheadline` rows), its advance width, and
/// the row height every line and the shimmer share.
struct DiffMetrics: Equatable {
    let pointSize: CGFloat
    let charWidth: CGFloat
    let rowHeight: CGFloat
    /// A hunk's sticky header: the footnote line with 10 pt around it, never under 28.
    let headerHeight: CGFloat

    init(size: DynamicTypeSize) {
        let traits = UITraitCollection(preferredContentSizeCategory: size.contentSizeCategory)
        pointSize = UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits).pointSize
        let font = UIFont.monospacedSystemFont(ofSize: pointSize, weight: .regular)
        charWidth = ceil(("0" as NSString).size(withAttributes: [.font: font]).width * 2) / 2
        rowHeight = ceil(font.lineHeight) + 4
        headerHeight = max(28, ceil(UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits).lineHeight) + 10)
    }

    /// The column's geometry from these heights: where each hunk starts and
    /// which one the viewport's top is in.
    var layout: DiffLayout { DiffLayout(rowHeight: rowHeight, headerHeight: headerHeight) }

    /// The pinned gutter: 8 pt, the widest number right-aligned, 6 pt, the
    /// sign in one character, 6 pt.
    func gutterWidth(digits: Int) -> CGFloat {
        8 + CGFloat(max(digits, 2)) * charWidth + 6 + charWidth + 6
    }

    func numberWidth(digits: Int) -> CGFloat {
        CGFloat(max(digits, 2)) * charWidth
    }
}

extension DynamicTypeSize {
    var contentSizeCategory: UIContentSizeCategory {
        switch self {
        case .xSmall: .extraSmall
        case .small: .small
        case .medium: .medium
        case .large: .large
        case .xLarge: .extraLarge
        case .xxLarge: .extraExtraLarge
        case .xxxLarge: .extraExtraExtraLarge
        case .accessibility1: .accessibilityMedium
        case .accessibility2: .accessibilityLarge
        case .accessibility3: .accessibilityExtraLarge
        case .accessibility4: .accessibilityExtraExtraLarge
        case .accessibility5: .accessibilityExtraExtraExtraLarge
        @unknown default: .large
        }
    }
}

/// The diff's own motion, named as the kit names its rows: nothing in the
/// screen inlines a curve or a duration.
enum DiffMotion {
    /// Previous and next hunk: 250 ms on the strong ease-out `(0.23, 1, 0.32, 1)`
    /// to the header's exact offset.
    static let jump: Animation = .timingCurve(0.23, 1, 0.32, 1, duration: 0.25)

    /// The finger on a hunk: an interactive spring, so a hunk caught
    /// mid-settle blends to the finger instead of jumping.
    static let track: Animation = .interactiveSpring(response: 0.15, dampingFraction: 0.86, blendDuration: 0.25)

    /// The settle after a release: no bounce, 0.35 s plus 0.4 ms per point
    /// of travel, never past 0.6 s, so a long flick glides and a nudge stops.
    static func settle(travel: CGFloat) -> Animation {
        .spring(duration: min(0.6, 0.35 + travel * 0.0004), bounce: 0)
    }
}

/// The desktop's diff colours: the `add-bg` and `del-bg` washes behind a
/// line (`Wash`, from the tokens) and the sign at medium in the readable
/// status ink, the same in the thread's diff and the Inbox's.
enum DiffPalette {
    /// Behind an added or removed line; nil for context.
    static func wash(_ kind: DiffLine.Kind) -> Color? {
        switch kind {
        case .add: Wash.add
        case .del: Wash.del
        case .context: nil
        }
    }

    /// The sign's ink; nil for context, which has no sign.
    static func ink(_ kind: DiffLine.Kind) -> Color? {
        switch kind {
        case .add: Tint.successText
        case .del: Tint.destructiveText
        case .context: nil
        }
    }

    static func sign(_ kind: DiffLine.Kind) -> String {
        switch kind {
        case .add: "+"
        case .del: "−"
        case .context: ""
        }
    }
}
