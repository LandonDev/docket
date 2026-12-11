import Foundation
import TempCodeContract

/// What the composer's one button does, the desktop's `ComposerIntent`
/// (lib/composerAction.ts): its glyph is what a tap would do.
public enum ComposerIntent: Hashable, Sendable {
    /// A turn from what is in the box.
    case send
    /// Into the live turn now (the corner glyph).
    case steer
    /// For the next turn (`queue.add`): a paused thread's tap, or a long press mid-turn.
    case queue
    /// The box is empty mid-turn: pause the turn.
    case pause

    /// The button's name, for VoiceOver and the long press's line.
    public var label: String {
        switch self {
        case .send: "Send"
        case .steer: "Steer"
        case .queue: "Queue for the next turn"
        case .pause: "Pause"
        }
    }
}

/// What the composer decides from the session: what its button does, when
/// it may act, and what the empty field says.
public enum ComposerRules {
    /// A turn is open: the host says it runs, starts or waits on the
    /// person, or this device just sent one. `watching` is not: a watching
    /// master's button is Send.
    public static func busy(status: SessionStatus?, sending: Bool) -> Bool {
        ComposerSlot.turnOpen(status) || sending
    }

    /// The desktop's `decideComposerAction`: paused queues (it goes on
    /// Continue); with no turn open it sends; mid-turn an empty box pauses
    /// and content steers, or queues while the long press holds. A photo is
    /// content as text is (`hasPhotos`): a photo in an otherwise empty box
    /// mid-turn steers.
    public static func intent(status: SessionStatus?, sending: Bool, hasText: Bool, hasPhotos: Bool = false, holding: Bool = false) -> ComposerIntent {
        if status == .paused { return .queue }
        if !busy(status: status, sending: sending) { return .send }
        if !hasText && !hasPhotos { return .pause }
        return holding ? .queue : .steer
    }

    /// The long press offers "Queue for the next turn" only mid-turn with
    /// content, where a tap would steer.
    public static func offersQueue(status: SessionStatus?, sending: Bool, hasText: Bool, hasPhotos: Bool = false) -> Bool {
        intent(status: status, sending: sending, hasText: hasText, hasPhotos: hasPhotos) == .steer
    }

    /// The button acts: Pause always (nothing to wait for), the rest once
    /// there is text or a photo and every photo is on the host; never while
    /// an action is already out.
    public static func enabled(_ intent: ComposerIntent, hasText: Bool, hasPhotos: Bool = false, photosSettled: Bool, inFlight: Bool) -> Bool {
        guard !inFlight else { return false }
        if intent == .pause { return true }
        return (hasText || hasPhotos) && photosSettled
    }

    /// The hold that turns a steer into a queue: the system's long press.
    public static let queueHold: Double = 0.5

    /// The field's placeholder: "Steer" for a root that takes direction (an
    /// implementation or orchestration thread, or a master of any type),
    /// "Message the agent" for a subagent, "Message" otherwise.
    public static func placeholder(for session: SessionMeta?) -> String {
        guard let session else { return "Message" }
        if session.parentId != nil { return "Message the agent" }
        if session.isMaster == true || session.threadType == .implementation || session.threadType == .orchestration { return "Steer" }
        return "Message"
    }
}

/// What the composer's button reads of its thread besides the typed words: the turn, the chips and photos in the
/// box, and whether anything may go out now. The bar builds one without reading the draft, and the button's own small
/// view joins it with the draft's `hasContent`, so the first key (and the last one deleted) runs that view and
/// leaves the bar, the box and the row under it as they were.
public struct ComposerSend: Sendable, Equatable {
    public var status: SessionStatus?
    public var sending: Bool
    /// A Work thread's chips wait in the box: words a send carries, as typed ones are.
    public var hasChips: Bool
    public var hasPhotos: Bool
    /// Every photo is on the host.
    public var photosSettled: Bool
    /// An action of this composer's is already out.
    public var inFlight: Bool
    /// The key or the link cannot act: nothing sends.
    public var blocked: Bool

    public init(status: SessionStatus?, sending: Bool, hasChips: Bool = false, hasPhotos: Bool = false, photosSettled: Bool = true, inFlight: Bool = false, blocked: Bool = false) {
        self.status = status
        self.sending = sending
        self.hasChips = hasChips
        self.hasPhotos = hasPhotos
        self.photosSettled = photosSettled
        self.inFlight = inFlight
        self.blocked = blocked
    }

    /// What the button does with `words` typed (`ComposerRules.intent`); a chip counts as words.
    public func intent(words: Bool, holding: Bool = false) -> ComposerIntent {
        ComposerRules.intent(status: status, sending: sending, hasText: words || hasChips, hasPhotos: hasPhotos, holding: holding)
    }

    /// The long press offers the queue (`ComposerRules.offersQueue`).
    public func offersQueue(words: Bool) -> Bool {
        ComposerRules.offersQueue(status: status, sending: sending, hasText: words || hasChips, hasPhotos: hasPhotos)
    }

    /// The button acts (`ComposerRules.enabled`), and never while blocked.
    public func enabled(words: Bool, holding: Bool = false) -> Bool {
        !blocked && ComposerRules.enabled(intent(words: words, holding: holding), hasText: words || hasChips, hasPhotos: hasPhotos, photosSettled: photosSettled, inFlight: inFlight)
    }

    /// A hardware Return may act: the button could, and what it would do is not Pause.
    public func returnSends(words: Bool, holding: Bool = false) -> Bool {
        enabled(words: words, holding: holding) && intent(words: words, holding: holding) != .pause
    }

    /// The box holds something not yet sent: words, a chip or a photo.
    public func unsent(words: Bool) -> Bool {
        words || hasChips || hasPhotos
    }
}

/// The composer's box, the desktop's (docs/LAYOUT.md "Composer"): one row,
/// `+` and the button (28 pt controls) 6 pt from the sides and 8 pt from
/// the top and bottom inside a 1 pt ring, the field in the prose type with
/// 3 pt above and below so its first line centres on the controls' line.
/// The empty box is 46 pt; each further line adds 22 pt upward while the
/// controls stay on the bottom line, up to 160 pt, then the field scrolls.
public enum ComposerHeight {
    public static let radius: Double = 12
    public static let side: Double = 6
    public static let edge: Double = 8
    public static let ring: Double = 1
    public static let fieldPad: Double = 3
    /// Between a control and the field.
    public static let gap: Double = 4
    public static let control = TranscriptLengths.composerControl
    public static let line = TranscriptScale.prose.lineHeight
    public static let maxHeight: Double = 160

    /// `+` and the button at the text size in use: 28 pt at the default size,
    /// growing with the prose type (`scaled`, the 28 pt read through the
    /// field's text style) and stopping at the 44 pt touch, so a large glyph
    /// never spills over the field and never takes the field's width.
    public static func control(scaled: Double) -> Double {
        min(max(scaled, control), TranscriptLengths.hitArea)
    }

    /// What a control's touch reaches beyond its drawn side, so the touch is
    /// 44 pt at every size.
    public static func hitOutset(control side: Double) -> Double {
        max(0, (TranscriptLengths.hitArea - side) / 2)
    }

    /// The box at `lines` lines of text, capped where it starts to scroll.
    public static func height(lines: Int) -> Double {
        min(maxHeight, natural(lines: lines))
    }

    /// The most lines the box shows before the field scrolls.
    public static var maxLines: Int {
        Int(((maxHeight - natural(lines: 0)) / line).rounded(.down))
    }

    /// The field's line cap at a text size: at the accessibility sizes a line is twice as tall and the
    /// keyboard takes most of the screen, so the field scrolls past two lines and the dock's controls stay
    /// above the keyboard.
    public static func maxLines(accessibilityText: Bool) -> Int {
        accessibilityText ? min(maxLines, 2) : maxLines
    }

    /// Whether the field draws the prose token's line box (22 on 15). The
    /// field's line cap is counted in the font's own lines, so at the
    /// accessibility sizes, where the box is a fifth taller than the font's
    /// line, two boxes overflow the two-line viewport and the first line is
    /// cut at the top; there the field keeps the font's line and both whole
    /// lines fit before it scrolls.
    public static func fieldLineBox(accessibilityText: Bool) -> Bool {
        !accessibilityText
    }

    public static func scrolls(lines: Int) -> Bool {
        lines > maxLines
    }

    /// Whether a field of `lines` scrolls under a cap of `maxLines` (a text size's own, `maxLines(accessibilityText:)`).
    public static func scrolls(lines: Int, maxLines: Int) -> Bool {
        lines > maxLines
    }

    /// The scroll offset that shows the caret's line with `margin` above and below it inside a viewport of
    /// `viewport` over `content`, or nil when it shows already: a caret in sight never moves the person's scroll.
    public static func caretOffset(caretTop: Double, caretBottom: Double, offset: Double, viewport: Double, content: Double, margin: Double) -> Double? {
        var target = offset
        if caretBottom + margin > offset + viewport {
            target = caretBottom + margin - viewport
        } else if caretTop - margin < offset {
            target = caretTop - margin
        }
        return settled(target, offset: offset, viewport: viewport, content: content)
    }

    /// The offset that shows the content's last line, or nil when it shows already.
    public static func endOffset(offset: Double, viewport: Double, content: Double) -> Double? {
        settled(content - viewport, offset: offset, viewport: viewport, content: content)
    }

    /// A drag mostly across, the one a back swipe could take; a drag up or down is the field's own scroll.
    public static func sideways(dx: Double, dy: Double) -> Bool {
        abs(dx) > abs(dy)
    }

    /// `target` kept inside the content, nil when it is where the view already is.
    private static func settled(_ target: Double, offset: Double, viewport: Double, content: Double) -> Double? {
        let kept = min(max(0, target), max(0, content - viewport))
        return abs(kept - offset) < reportSlack ? nil : kept
    }

    /// A keystroke (Return included) and the clear after a send snap the
    /// height; a paste of more than one line eases it over `base`.
    /// The lengths are read in bytes, which a string knows without a walk,
    /// and the lines are counted only for a change of more than one byte: a
    /// key costs nothing here however long the draft is.
    public static func eases(from old: String, to new: String) -> Bool {
        new.utf8.count - old.utf8.count > 1 && lineCount(new) > lineCount(old)
    }

    /// A paste of more than one line, told from the inserted text alone (a text view's delegate sees the insert
    /// before it lands): more than one byte, with a line break in it. Return is one byte and snaps.
    public static func eases(inserted: String) -> Bool {
        inserted.utf8.count > 1 && inserted.contains(where: \.isNewline)
    }

    /// The field tells the layout its height only when it moved by more than this: a key that stays on its line
    /// tells nothing, and a sub-pixel difference between two measures is no change.
    public static let reportSlack: Double = 0.5

    /// Whether a newly measured field height is worth telling (`reportSlack`).
    public static func moved(from old: Double, to new: Double) -> Bool {
        abs(new - old) > reportSlack
    }

    /// The field's height at `lines` lines of `line` points each, never under one line and never past the cap,
    /// where it starts to scroll.
    public static func fieldHeight(lines: Int, maxLines: Int, line: Double) -> Double {
        Double(min(max(lines, 1), max(maxLines, 1))) * line
    }

    private static func natural(lines: Int) -> Double {
        2 * (edge + ring) + 2 * fieldPad + line * Double(max(0, lines))
    }

    private static func lineCount(_ text: String) -> Int {
        text.reduce(1) { $1.isNewline ? $0 + 1 : $0 }
    }
}
