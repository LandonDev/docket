#if canImport(AppKit)
import AimKit
import AppKit
import ComputerProtocol
import QuartzCore

/// One borderless panel per display, made when the process starts and kept hidden (§32.2). It only draws: it
/// takes no mouse, so an app's own hit test still answers under it, and capture leaves it out of every picture.
@MainActor
final class Overlay {
    struct Screen {
        let display: AimDisplay
        let panel: NSPanel
        let frozen: CALayer
        let outline: CAShapeLayer
        let area: CAShapeLayer
        let marks: CALayer
    }

    static let aimBlue = NSColor.systemBlue.cgColor
    static let ink = CGColor(gray: 0.1, alpha: 1)
    static let ring = CGColor(gray: 1, alpha: 1)

    private(set) var screens: [Screen] = []
    private(set) var shown = false

    init() {
        rebuild()
    }

    /// The panels again for the displays there are now (a display came or went).
    func rebuild() {
        for s in screens { s.panel.orderOut(nil) }
        screens = LiveWindows.displays().compactMap(make)
        if shown { show() }
    }

    var windowNumbers: Set<Int> { Set(screens.map { $0.panel.windowNumber }) }

    func show() {
        shown = true
        for s in screens { s.panel.orderFrontRegardless() }
        CATransaction.flush()
    }

    func hide() {
        shown = false
        quietly {
            for s in screens {
                s.frozen.contents = nil
                s.outline.path = nil
                s.area.path = nil
                s.marks.sublayers = nil
            }
        }
        for s in screens { s.panel.orderOut(nil) }
    }

    /// The still picture of one display: from now the screen holds still under the marks.
    func freeze(display: UInt32, image: CGImage) {
        quietly { for s in screens where s.display.id == display { s.frozen.contents = image } }
    }

    /// The hover outline, global points; nil clears it.
    func outline(_ r: Rect?) {
        quietly { for s in screens { s.outline.path = r.flatMap { path(local($0, s.display), inset: -1) } } }
    }

    /// The area a drag is taking.
    func area(_ r: Rect?) {
        quietly { for s in screens { s.area.path = r.flatMap { path(local($0, s.display), inset: 0) } } }
    }

    /// The placed marks: ink with a white ring, each with its number.
    func draw(_ marks: [AimMark]) {
        quietly {
            for s in screens {
                s.marks.sublayers = nil
                for m in marks where PictureRule.overlaps(m.frame, s.display.frame) {
                    for layer in Self.markLayers(m, in: s.display) { s.marks.addSublayer(layer) }
                }
            }
        }
    }

    /// Commits what was set this turn of the run loop, so a time stamp after it is a drawn frame's.
    func commit() {
        CATransaction.flush()
    }

    private func make(_ d: AimDisplay) -> Screen? {
        guard let screen = NSScreen.screens.first(where: { ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == d.id }) else { return nil }
        let panel = NSPanel(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .screenSaver
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.ignoresMouseEvents = true
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.sharingType = .none
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.animationBehavior = .none
        panel.setFrame(screen.frame, display: false)
        let view = NSView(frame: NSRect(origin: .zero, size: screen.frame.size))
        view.wantsLayer = true
        let root = CALayer()
        root.isGeometryFlipped = true
        root.frame = view.bounds
        root.contentsScale = d.scale
        view.layer = root
        let frozen = CALayer()
        frozen.frame = root.bounds
        frozen.contentsGravity = .resize
        let marks = CALayer()
        marks.frame = root.bounds
        let outline = Self.shape(stroke: Self.aimBlue, width: 2, fill: NSColor.systemBlue.withAlphaComponent(0.08).cgColor, scale: d.scale)
        let area = Self.shape(stroke: Self.aimBlue, width: 1.5, fill: NSColor.systemBlue.withAlphaComponent(0.12).cgColor, scale: d.scale)
        for layer in [frozen, marks, outline, area] as [CALayer] {
            layer.frame = root.bounds
            layer.actions = ["contents": NSNull(), "path": NSNull(), "sublayers": NSNull()]
            root.addSublayer(layer)
        }
        panel.contentView = view
        return Screen(display: d, panel: panel, frozen: frozen, outline: outline, area: area, marks: marks)
    }

    private static func shape(stroke: CGColor, width: CGFloat, fill: CGColor, scale: Double) -> CAShapeLayer {
        let l = CAShapeLayer()
        l.strokeColor = stroke
        l.fillColor = fill
        l.lineWidth = width
        l.contentsScale = scale
        return l
    }

    private static func markLayers(_ m: AimMark, in d: AimDisplay) -> [CALayer] {
        let r = local(m.frame, d).insetBy(dx: -3, dy: -3)
        let ring = shape(stroke: Overlay.ring, width: 4, fill: CGColor(gray: 0, alpha: 0), scale: d.scale)
        ring.path = CGPath(rect: r, transform: nil)
        let line = shape(stroke: Overlay.ink, width: 2, fill: CGColor(gray: 0, alpha: 0), scale: d.scale)
        line.path = CGPath(rect: r, transform: nil)
        let c = MarkBook.badgeCentre(m.frame)
        let centre = CGPoint(x: c.x - d.frame.x, y: c.y - d.frame.y)
        let radius = MarkBook.badgeRadius
        let badge = shape(stroke: Overlay.ring, width: 2, fill: Overlay.ink, scale: d.scale)
        badge.path = CGPath(ellipseIn: CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2), transform: nil)
        let text = CATextLayer()
        text.string = "\(m.n)"
        text.font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        text.fontSize = 12
        text.foregroundColor = Overlay.ring
        text.alignmentMode = .center
        text.contentsScale = d.scale
        text.frame = CGRect(x: centre.x - radius, y: centre.y - 7.5, width: radius * 2, height: 15)
        return [ring, line, badge, text]
    }

    private func path(_ r: CGRect, inset: CGFloat) -> CGPath {
        CGPath(rect: r.insetBy(dx: inset, dy: inset), transform: nil)
    }

    private func quietly(_ body: () -> Void) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        body()
        CATransaction.commit()
    }
}

/// A global rect in a display's own flipped points.
private func local(_ r: Rect, _ d: AimDisplay) -> CGRect {
    CGRect(x: r.x - d.frame.x, y: r.y - d.frame.y, width: r.w, height: r.h)
}
#endif
