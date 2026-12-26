import SwiftUI
import UIKit

/// A file's words to read: the code face, selectable, with the system's find, standing at the line a link named.
struct CodeReader: UIViewRepresentable {
    let text: String
    var line: Int?

    func makeUIView(context: Context) -> LineTextView {
        let view = LineTextView()
        view.isEditable = false
        view.isFindInteractionEnabled = true
        view.alwaysBounceVertical = true
        view.adjustsFontForContentSizeCategory = true
        view.backgroundColor = .clear
        view.tintColor = UIColor(Tint.accent)
        let side = Layout.textEdge - view.textContainer.lineFragmentPadding
        view.textContainerInset = UIEdgeInsets(top: Layout.rowGap, left: side, bottom: Layout.textEdge, right: side)
        view.accessibilityIdentifier = "host-file-text"
        return view
    }

    func updateUIView(_ view: LineTextView, context: Context) {
        let base = UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)).pointSize
        view.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .monospacedSystemFont(ofSize: base, weight: .regular))
        view.textColor = UIColor(Ink.foreground)
        guard view.text != text else { return }
        view.text = text
        view.show(line: line, wash: UIColor(Surface.muted))
    }
}

/// A text view that goes to a line at its first layout, when it knows how wide its lines are.
final class LineTextView: UITextView {
    private var target: NSRange?

    func show(line: Int?, wash: UIColor) {
        guard let line, line > 0 else { return }
        let words = text as NSString
        var at = 0
        for _ in 1 ..< max(line, 1) {
            let next = NSMaxRange(words.lineRange(for: NSRange(location: at, length: 0)))
            guard next > at, next < words.length else { break }
            at = next
        }
        let range = words.lineRange(for: NSRange(location: at, length: 0))
        textStorage.addAttribute(.backgroundColor, value: wash, range: range)
        target = range
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let range = target, bounds.width > 0, let start = position(from: beginningOfDocument, offset: range.location) else { return }
        target = nil
        let y = caretRect(for: start).minY
        // A third down the page, so what leads to the line is in view with it.
        let top = -adjustedContentInset.top
        let most = max(top, contentSize.height + adjustedContentInset.bottom - bounds.height)
        setContentOffset(CGPoint(x: 0, y: min(most, max(top, y - bounds.height / 3))), animated: false)
    }
}
