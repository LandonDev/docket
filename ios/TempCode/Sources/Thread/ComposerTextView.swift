import SwiftUI
import TempCodeClient
import UIKit
import UniformTypeIdentifiers

// The thread composer's field as a text view of UIKit's own. The system's
// field (`TextField(axis: .vertical)`) ran SwiftUI on every key: the binding,
// the field's body, a new measure of the text view, a layout. Here a key runs
// none of it. The text view keeps the words; the draft hears each change and
// writes back only what it was told from outside (`ComposerDraft.revision`);
// the layout hears the height only when a line was added or taken
// (`FieldHeight`). What stays per key is TextKit laying the changed line out.

/// The field's height as its text view last counted it, the one thing the layout reads of the typing. Written
/// only when the height moved by more than `ComposerHeight.reportSlack`, so a key that stays on its line tells
/// SwiftUI nothing.
@Observable
final class FieldHeight {
    /// Nil until the text view first tells one: until then the field is the one line its view answers with.
    var value: CGFloat?
}

/// The box's line to its field's text view: a tap on the box's padding gives the field the keys in that touch,
/// with no SwiftUI update between, so no comparison that skips the dock and no stale flag can drop it. Plain
/// storage, outside observation.
@MainActor
final class FieldFocus {
    weak var view: FieldTextView?

    /// The text view takes the keys now; false when it is not on screen to take them.
    @discardableResult
    func take() -> Bool {
        guard let view, view.window != nil else { return false }
        return view.isFirstResponder || view.becomeFirstResponder()
    }
}

/// The thread composer's field: the text view, at the height it last told. This body reads the draft's count of
/// named writes, the screen's focus flag and that height, and nothing of the text, so it runs on a send's clear,
/// a focus change and a wrapped line, never on a key. On an iPad it also carries the composer's keys
/// (`ComposerReturnAction`): Return and Escape are the text view's own presses, ⌘Return the composer's key command.
struct ComposerTextField: View {
    let draft: ComposerDraft
    let prompt: String
    let label: String
    @Binding var focused: Bool
    /// The box's line to the text view (`FieldFocus`).
    let field: FieldFocus
    /// Takes the pictures of a paste; nil where the box carries none, and the field then pastes words alone.
    var onPictures: (([NSItemProvider]) -> Void)?
    @State private var height = FieldHeight()
    @Environment(\.composerReturn) private var action
    /// At a regular width alone.
    @Environment(\.shellFrame) private var frame
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The composer's keys where a hardware Return acts: an iPad's thread at a regular width.
    private var keys: ComposerReturnAction? { frame == .stack ? nil : action }

    var body: some View {
        ComposerTextView(draft: draft, revision: draft.revision, prompt: prompt, label: label, focus: $focused, asked: focused, field: field, height: height, eases: !reduceMotion, keys: keys, onPictures: onPictures)
            // The lines the text view counted; while a paste eases the box open, the view shows its last lines.
            .frame(height: height.value, alignment: .bottom)
            .clipped()
            // ⌘Return as the composer's key command, the Send button's own action (the thread's composer alone).
            .composerSendKey(focused: focused && keys != nil, canSend: keys?.canSend() ?? false) { keys?.send() }
            // While the field has the keys the window's list keys stand aside (`ListMove.keysGoToList`).
            .holdsDeskKeys(.field, while: focused)
            #if DEBUG
            .task {
                // The marked case with no input method: the words set as marked text in this field once it has the keys.
                guard let text = TestHooks.markedText, action != nil else { return }
                for _ in 0..<40 {
                    try? await Task.sleep(for: .milliseconds(250))
                    guard !Task.isCancelled else { return }
                    if focused, FieldInput.setMarked(text) { return KeyLog.write("marked set=\(text)") }
                }
            }
            #endif
    }
}

/// The text view under the field. `updateUIView` writes the draft's words into it only when `revision` moved (a
/// named write: a send's clear, a refusal's restore, a seed, a mention's pick), and asks for or lets go of the keys
/// only when `asked` changed; `sizeThatFits` answers with the height last counted and lays nothing out.
struct ComposerTextView: UIViewRepresentable {
    let draft: ComposerDraft
    /// The draft's count of named writes, read by the field's body so this view is told when it moves.
    let revision: Int
    let prompt: String
    let label: String
    /// The screen's focus flag: written when the field takes or loses the keys by itself.
    let focus: Binding<Bool>
    /// What the flag asks for now.
    let asked: Bool
    /// Handed the text view, for a tap on the box's padding.
    let field: FieldFocus
    let height: FieldHeight
    /// A paste of more than one line eases the height (off under Reduce Motion).
    let eases: Bool
    /// The composer's Return and Escape; nil where the system's stand.
    let keys: ComposerReturnAction?
    /// The box's taker of pasted pictures.
    let onPictures: (([NSItemProvider]) -> Void)?

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> FieldTextView {
        let view = FieldTextView()
        context.coordinator.adopt(view)
        return view
    }

    func updateUIView(_ view: FieldTextView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        if field.view !== view { field.view = view }
        view.onPictures = onPictures
        view.prompt = prompt
        if view.accessibilityLabel != label { view.accessibilityLabel = label }
        coordinator.takeDraft(into: view)
        coordinator.takeFocus(view)
    }

    /// The offered width at the height last counted: no text is measured here, however often the layout asks.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: FieldTextView, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? proposal.replacingUnspecifiedDimensions().width, height: context.coordinator.height)
    }

    final class Coordinator: NSObject, UITextViewDelegate, UITextDropDelegate, UIGestureRecognizerDelegate {
        var parent: ComposerTextView
        /// The draft's named writes this field has taken.
        private var taken: Int
        /// The focus last asked of the field, or last told by it, kept in step at once with the view's own begin and
        /// end of editing: a new ask is one that differs from this.
        private var wanted = false
        /// The flag write the field has scheduled and not yet made: a flag that still says otherwise is stale.
        private var telling: Bool?
        private var tellTask: Task<Void, Never>?
        /// The focus asked and not yet acted on: a newer ask replaces it, so an open, a close and an open again
        /// never land out of order.
        private var settleTask: Task<Void, Never>?
        /// The height last told to the layout: what `sizeThatFits` answers.
        private(set) var height: CGFloat = 0
        /// The insert in hand is a paste of more than one line: the height eases this once.
        private var pasting = false
        /// A write of ours is going into the view: what the view says of it is no edit of the person's.
        private var writing = false
        /// The field's words when a named write had to wait on a dictation; nil with none waiting.
        private var waitedOn: String?
        private weak var field: FieldTextView?

        init(_ parent: ComposerTextView) {
            self.parent = parent
            taken = parent.revision
        }

        /// The new view's set-up: its type, its hooks back here, the draft's words (a draft kept through a fold is
        /// shown again), and one line's height until the first layout counts the lines.
        func adopt(_ view: FieldTextView) {
            field = view
            parent.field.view = view
            view.onPictures = parent.onPictures
            view.setUp()
            view.delegate = self
            view.textDropDelegate = self
            view.prompt = parent.prompt
            view.accessibilityLabel = parent.label
            view.onKey = { [weak self, weak view] key, phase in
                guard let self, let view else { return false }
                return self.press(key, phase, in: view)
            }
            view.onMeasure = { [weak self, weak view] in
                guard let self, let view else { return }
                self.measure(view, eased: false)
            }
            view.onWindow = { [weak self, weak view] in
                guard let self, let view else { return }
                if view.window == nil {
                    // Gone from the screen with the keys asked and not taken: the flag must not stay true.
                    if self.wanted, !view.isFirstResponder { self.tell(false) }
                    return
                }
                // Out of the pass that moved the view: taking the keys lays the keyboard out.
                self.settle(view)
            }
            let hold = UIPanGestureRecognizer(target: nil, action: nil)
            hold.cancelsTouchesInView = false
            hold.delaysTouchesEnded = false
            hold.delegate = self
            view.addGestureRecognizer(hold)
            // A dictation that ends lets a named write that waited on it in.
            NotificationCenter.default.addObserver(self, selector: #selector(inputModeChanged), name: UITextInputMode.currentInputModeDidChangeNotification, object: nil)
            write(parent.draft.text, into: view)
            height = view.typing.line
            note()
        }

        // MARK: the draft's named writes

        /// A named write goes into the view once. Marked words end first (an input method's composition is the
        /// person's, and a send takes it with the rest); a dictation still being heard is never written over:
        /// the write waits for it to end, and what was said meanwhile is kept after the draft's words.
        func takeDraft(into view: FieldTextView) {
            guard taken != parent.revision else { return }
            if view.dictating {
                if waitedOn == nil { waitedOn = view.text }
                return
            }
            taken = parent.revision
            writing = true
            if view.markedTextRange != nil { view.unmarkText() }
            var text = parent.draft.text
            var saidSince = false
            if let before = waitedOn, let now = view.text, now.count > before.count, now.hasPrefix(before) {
                text += String(now.dropFirst(before.count))
                saidSince = true
            }
            waitedOn = nil
            if view.text != text {
                write(text, into: view)
                measure(view, eased: false)
                view.revealCaret()
            }
            writing = false
            // Words a dictation added after the write are the person's own: the draft hears them as typed.
            if saidSince { parent.draft.typeFromField(text) }
            note()
        }

        /// The words into the view, every character in the field's type, the caret after the last.
        private func write(_ text: String, into view: FieldTextView) {
            view.attributedText = NSAttributedString(string: text, attributes: view.typing.attributes)
            view.typingAttributes = view.typing.attributes
            let end = NSRange(location: view.textStorage.length, length: 0)
            // A caret write that moves nothing still makes the keyboard forget what it was correcting.
            if view.selectedRange != end { view.selectedRange = end }
            view.showPrompt()
        }

        @objc private func inputModeChanged() {
            guard let field else { return }
            takeDraft(into: field)
        }

        // MARK: the person's edits

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            pasting = ComposerHeight.eases(inserted: text)
            (textView as? FieldTextView)?.holdType()
            return true
        }

        /// One change of the person's: the draft hears the words as they stand (marked ones too, as the system's
        /// field gave them), and the lines are counted. No SwiftUI runs unless a flag of the draft's flipped or
        /// the height moved.
        func textViewDidChange(_ textView: UITextView) {
            guard !writing, let view = textView as? FieldTextView else { return }
            view.settleType()
            view.holdType()
            view.showPrompt()
            let eased = pasting
            pasting = false
            // A named write still waits on a dictation: it is taken first, and the draft is told nothing until
            // then. While it waits the field shows what is being said, at that text's own height.
            if taken != parent.revision {
                takeDraft(into: view)
                if taken != parent.revision { measure(view, eased: false) }
                return
            }
            parent.draft.typeFromField(view.text)
            measure(view, eased: eased)
            // The line typed on stays in sight past the cap, after the bounds and content size settle.
            view.revealCaret()
            note()
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard !writing, let view = textView as? FieldTextView else { return }
            view.holdType()
            // The caret moved by a key or a tap: its line is shown. A drag through the words moves no caret, so
            // the person's own scroll up to the first lines is never pulled back.
            if !view.isDragging, !view.isDecelerating { view.revealCaret() }
        }

        /// The Duo proof's fold run holds the typed draft (UTF-16 units) unchanged through every fold.
        private func note() {
            #if DEBUG
            LayoutProbe.note("draftChars", String(parent.draft.text.utf16.count))
            #endif
        }

        // MARK: the height

        /// Counts the lines and tells the layout only when the height moved by more than half a point: the one
        /// SwiftUI write a wrapped line makes. Past the cap the view scrolls and the height stays.
        func measure(_ view: FieldTextView, eased: Bool) {
            // Before the first layout the view has no width to wrap at.
            guard view.bounds.width > 0 else { return }
            let typing = view.typing
            let laid = view.lines(upTo: typing.maxLines)
            let scrolls = ComposerHeight.scrolls(lines: laid.count, maxLines: typing.maxLines)
            if view.isScrollEnabled != scrolls {
                view.scrolls(scrolls)
                // Turned on, the view starts at its top: the caret's line is brought back into it once the new
                // bounds and content size are laid out.
                if scrolls { view.revealCaret() }
            }
            if scrolls { view.fitContent() }
            let counted = typing.box.map { CGFloat(ComposerHeight.fieldHeight(lines: laid.count, maxLines: typing.maxLines, line: Double($0))) }
            let new = counted ?? max(laid.bottom, typing.line)
            guard ComposerHeight.moved(from: Double(height), to: Double(new)) else { return }
            let grew = new > height
            height = new
            // A paste of more than one line eases the box open over `base`; a key, a clear and a fold snap.
            if eased, grew, parent.eases {
                withAnimation(Motion.base) { parent.height.value = new }
            } else {
                Motion.withoutAnimation { parent.height.value = new }
            }
        }

        // MARK: focus

        /// The screen's flag changed: the field takes the keys or lets them go, out of the update pass. A flag that
        /// still says what the field told it before its last change (a write not yet made) is stale and does
        /// nothing, so a keyboard the person put away never comes back by it. A flag the view disagrees with is
        /// acted on even when it asks what was last asked: a keyboard put away by Escape, a swipe or a tap
        /// elsewhere leaves nothing behind that blocks the next tap.
        func takeFocus(_ view: FieldTextView) {
            if let telling, parent.asked != telling { return }
            let asked = parent.asked
            guard asked != wanted || asked != view.isFirstResponder else { return }
            wanted = asked
            settle(view)
        }

        /// What was asked, acted on at the next turn; a newer ask cancels the older.
        private func settle(_ view: FieldTextView) {
            settleTask?.cancel()
            settleTask = Task { [weak self, weak view] in
                guard let self, let view, !Task.isCancelled else { return }
                self.settleFocus(view)
            }
        }

        private func settleFocus(_ view: FieldTextView) {
            if wanted, !view.isFirstResponder {
                // Not in a window yet: asked again when it joins one (`onWindow`).
                guard view.window != nil else { return }
                if !view.becomeFirstResponder() { tell(false) }
            } else if !wanted, view.isFirstResponder {
                view.resignFirstResponder()
            }
        }

        /// The field took or lost the keys (a tap in it, the keyboard put away, the view gone): what it wants
        /// follows at once, and the flag on the next turn, since a view can lose the keys inside a SwiftUI update.
        /// The latest of a burst is the one written.
        private func tell(_ has: Bool) {
            wanted = has
            telling = has
            tellTask?.cancel()
            tellTask = Task { [weak self] in
                guard let self, !Task.isCancelled else { return }
                self.telling = nil
                if self.parent.focus.wrappedValue != has { self.parent.focus.wrappedValue = has }
            }
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            settleTask?.cancel()
            tell(true)
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            settleTask?.cancel()
            tell(false)
            // The keys went, and any dictation with them: a named write that waited is taken.
            if let view = textView as? FieldTextView { takeDraft(into: view) }
        }

        // MARK: Return and Escape from a hardware keyboard

        /// The composer's Return rule on the field's own press (`DeskKeys.returnAct`): key-down acts, a held
        /// Return after a send is swallowed, ⇧Return types a line where Return sends, and marked text, the
        /// mention list and anything else are the system's. Escape shuts an open mention list. True when the
        /// press is taken. A software keyboard's Return is typed text, not a press, so it never comes here.
        private func press(_ key: UIKey, _ phase: DeskKeys.KeyPhase, in view: FieldTextView) -> Bool {
            if key.keyCode == .keyboardEscape {
                // Escape over an open mention list shuts it, the words kept; anything else is the system's.
                guard phase == .down, let action = parent.keys, action.mentionListOpen() else { return false }
                action.shutMention()
                return true
            }
            let modifiers = KeyCombo.Modifiers(key.modifierFlags)
            #if DEBUG
            // First, before any guard: the next run reads whether a key reached the field at all.
            KeyLog.write("return heard phase=\(phase) mods=\(KeyCombo(.return, modifiers).text) action=\(parent.keys != nil)")
            #endif
            // ⌘Return is the composer's key command (`composerSendKey`), which UIKit asks once the field passes it on.
            guard let action = parent.keys, !modifiers.contains(.command) else { return false }
            let marks: DeskKeys.FieldMarks = view.markedTextRange == nil ? .clear : .marked
            let mentions = action.mentionListOpen()
            let canSend = action.canSend()
            let act = DeskKeys.returnAct(key: .return, modifiers: modifiers, phase: phase, hardware: true, marks: marks,
                                         mentionListOpen: mentions, returnSends: DeskKeyFlags.current.returnSends, canSend: canSend)
            #if DEBUG
            KeyLog.write("return phase=\(phase) mods=\(KeyCombo(.return, modifiers).text) marks=\(marks) mention=\(mentions) canSend=\(canSend) -> \(act)")
            #endif
            switch act {
            case .send:
                action.send()
                return true
            case .swallow:
                return true
            case .newLine:
                view.insertText("\n")
                return true
            case .system:
                return false
            }
        }

        // MARK: drops

        /// Plain text alone is typed from a drop. Anything else is refused, so a row dragged in as a chip
        /// (`ChipDrag`) is the box's to take and its JSON is never typed.
        func textDroppableView(_ textDroppableView: UIView & UITextDroppable, proposalForDrop drop: UITextDropRequest) -> UITextDropProposal {
            FieldDrop.plainText(drop.dropSession.items.map(\.itemProvider)) ? drop.suggestedProposal : UITextDropProposal(operation: .cancel)
        }

        // MARK: the back swipe

        /// The hold begins only while the field has the keys: with the keyboard down a drag from the field is a
        /// back swipe like any other. A drag up or down is the text view's own scroll through a long draft: the hold stays out of it, and
        /// only a sideways drag, the one a back swipe could take, holds the stack's back gestures.
        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard let field, field.isFirstResponder else { return false }
            guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return true }
            let velocity = pan.velocity(in: field)
            return ComposerHeight.sideways(dx: Double(velocity.x), dy: Double(velocity.y))
        }

        /// The hold stands beside the text view's own gestures and takes nothing from them.
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            true
        }

        /// While the field has the keys, a drag that starts in it selects text or moves the caret: the stack's
        /// back gestures (the edge swipe, and the swipe from anywhere in the content) wait for the hold to fail,
        /// so they never move the page under that drag.
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            var responder = field?.next
            while let current = responder {
                if let navigation = current as? UINavigationController {
                    if otherGestureRecognizer === navigation.interactivePopGestureRecognizer { return true }
                    if #available(iOS 26.0, *), otherGestureRecognizer === navigation.interactiveContentPopGestureRecognizer { return true }
                }
                responder = current.next
            }
            return false
        }
    }
}

/// The prose token as the text view types it at a text size: the scaled font, the token's line box where the
/// field draws one (`ComposerHeight.fieldLineBox`), and the line cap at that size (`ComposerHeight.maxLines`).
struct FieldTyping {
    let font: UIFont
    /// The line box in points; nil at the accessibility sizes, where the field keeps the font's own line.
    let box: CGFloat?
    /// The most lines shown before the field scrolls.
    let maxLines: Int
    /// What every character is typed in.
    let attributes: [NSAttributedString.Key: Any]

    /// `foreground`, the words; `faint`, the placeholder (`Ink`).
    static let ink = UIColor(token: TokenValues.foreground)
    static let faint = UIColor(token: TokenValues.faintForeground, firmer: TokenValues.mutedForeground)

    init(traits: UITraitCollection) {
        let spec = TranscriptType.prose
        let size = UIFontMetrics(forTextStyle: spec.style.uiTextStyle).scaledValue(for: CGFloat(spec.size), compatibleWith: traits)
        let font = spec.mono
            ? UIFont.monospacedSystemFont(ofSize: size, weight: spec.weight.uiFont)
            : UIFont.systemFont(ofSize: size, weight: spec.weight.uiFont)
        let large = traits.preferredContentSizeCategory.isAccessibilityCategory
        let box = ComposerHeight.fieldLineBox(accessibilityText: large) ? CGFloat(spec.lineHeight(atSize: Double(size))) : nil
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: Self.ink]
        if spec.tracking != 0 { attributes[.kern] = CGFloat(spec.tracking) * size }
        if let box {
            let paragraph = NSMutableParagraphStyle()
            paragraph.minimumLineHeight = box
            paragraph.maximumLineHeight = box
            attributes[.paragraphStyle] = paragraph
            // TextKit stands a taller line's words on its bottom edge: half the spare room lifts them to the
            // middle of the box, the controls' line.
            attributes[.baselineOffset] = (box - font.lineHeight) / 2
        }
        self.font = font
        self.box = box
        self.attributes = attributes
        maxLines = ComposerHeight.maxLines(accessibilityText: large)
    }

    /// One line's height: the box, or the font's own line.
    var line: CGFloat { box ?? font.lineHeight.rounded(.up) }
}

/// What the field takes from a drag or a paste, by the kinds its items offer.
enum FieldDrop {
    /// Plain text among the items: the one thing the field types from a drop.
    static func plainText(_ providers: [NSItemProvider]) -> Bool {
        providers.contains { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }
    }

    /// A chip's drag: JSON and no plain text (`ChipDrag`). The field stands aside for it, so it reaches the box.
    static func chip(_ providers: [NSItemProvider]) -> Bool {
        !plainText(providers) && providers.contains { $0.hasItemConformingToTypeIdentifier(UTType.json.identifier) }
    }
}

/// The composer's text view: no insets, so its words start at its own corner, on the box's line; no scrolling
/// until the line cap; its placeholder a label of its own in the same type; and the hardware keys the composer
/// takes handed over before the system sees them. Its height is the field's to tell (`FieldHeight`), counted in
/// lines here (`lines(upTo:)`), so UIKit's own measure of the whole text is never asked for.
final class FieldTextView: UITextView {
    /// A hardware Return or Escape: true when the composer took the press, and the system never sees it.
    var onKey: ((UIKey, DeskKeys.KeyPhase) -> Bool)?
    /// The pictures of a paste, handed to the box (`ComposerTextField.onPictures`).
    var onPictures: (([NSItemProvider]) -> Void)?
    /// The width moved (the first layout, a fold, a rotation) or the text size did: the lines are counted again.
    var onMeasure: (() -> Void)?
    /// The view joined a window (a focus asked for before it could be taken is taken now) or left one.
    var onWindow: (() -> Void)?
    /// The caret's line is to be brought into sight at the next layout, once the bounds and content size settle.
    private var caretWaits = false

    private(set) var typing = FieldTyping(traits: .current)
    /// The placeholder's words, drawn while the field is empty and read by VoiceOver as its value.
    var prompt = "" {
        didSet { if prompt != oldValue { drawPrompt() } }
    }

    private let promptLabel = UILabel()
    /// The TextKit 1 stack's text, held here: the view keeps its container, the container only a weak tie back.
    private let storage: NSTextStorage

    /// TextKit 1, named at the start: reading `layoutManager` on a TextKit 2 view swaps its engine under a live
    /// edit, which can leave typed words laid out and never drawn. A designated init, not UIKit's
    /// `init(usingTextLayoutManager:)`: that factory skips this class's stored properties, and the first prompt drawn
    /// read a nil string.
    init() {
        let storage = NSTextStorage()
        let layout = NSLayoutManager()
        // Laid out whole, never only the lines in sight: a draft past the cap laid out in part had no content
        // below its first lines to scroll to, and counted too few lines to grow.
        layout.allowsNonContiguousLayout = false
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)
        self.storage = storage
        super.init(frame: .zero, textContainer: container)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
    private var laidWidth: CGFloat = 0
    /// The text size changed under marked words: the type is rebuilt once they are done.
    private var typeWaits = false
    /// The composer's keys now down, and those of them it took: a press that comes again while its key is down
    /// is the key repeating, and a key taken going down is taken coming up.
    private var down: Set<UIKeyboardHIDUsage> = []
    private var took: Set<UIKeyboardHIDUsage> = []

    /// What the input mode calls itself while a dictation is being heard.
    private static let dictationMode = "dictation"

    /// A dictation is being heard into this field.
    var dictating: Bool { isFirstResponder && textInputMode?.primaryLanguage == Self.dictationMode }

    func setUp() {
        backgroundColor = .clear
        textContainerInset = .zero
        textContainer.lineFragmentPadding = 0
        scrolls(false)
        // Scrolling a long draft never puts the keyboard away: the transcript above owns that drag.
        keyboardDismissMode = .none
        // The words start at the view's own corner wherever the dock stands: no inset for a safe area or the keys.
        contentInsetAdjustmentBehavior = .never
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        if #available(iOS 26.0, *) {
            // The dock is a bar with a scroll edge effect, and UIKit can hang that effect on this scroll view too:
            // its backdrop then draws over the typed words.
            for edge in [topEdgeEffect, leftEdgeEffect, bottomEdgeEffect, rightEdgeEffect] { edge.isHidden = true }
        }
        promptLabel.isAccessibilityElement = false
        promptLabel.numberOfLines = 1
        addSubview(promptLabel)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: FieldTextView, _: UITraitCollection) in
            view.retype()
        }
        retype()
    }

    // MARK: the type

    /// The type at the text size in use, on the words already there and on the next ones typed. Never over
    /// marked words: an input method's composition is rebuilt by nobody but itself.
    private func retype() {
        guard markedTextRange == nil else {
            typeWaits = true
            return
        }
        typeWaits = false
        typing = FieldTyping(traits: traitCollection)
        font = typing.font
        textColor = FieldTyping.ink
        if textStorage.length > 0 {
            textStorage.setAttributes(typing.attributes, range: NSRange(location: 0, length: textStorage.length))
        }
        typingAttributes = typing.attributes
        drawPrompt()
        onMeasure?()
    }

    /// A text size that changed under marked words is taken now that they are done.
    func settleType() {
        if typeWaits { retype() }
    }

    /// UIKit drops the line box from what the next key types whenever the field is empty or the caret moved to
    /// where there is none: it goes back on. Written only when it is missing.
    func holdType() {
        guard let box = typing.box, markedTextRange == nil else { return }
        let held = typingAttributes[.paragraphStyle] as? NSParagraphStyle
        guard held?.minimumLineHeight != box || held?.maximumLineHeight != box else { return }
        typingAttributes = typing.attributes
    }

    // MARK: the placeholder

    private func drawPrompt() {
        var attributes = typing.attributes
        attributes[.foregroundColor] = FieldTyping.faint
        promptLabel.attributedText = NSAttributedString(string: prompt, attributes: attributes)
        // A prompt is one line, cut at its end.
        promptLabel.lineBreakMode = .byTruncatingTail
        showPrompt()
        setNeedsLayout()
    }

    /// The placeholder shows while the field holds nothing, marked words included.
    func showPrompt() {
        let hidden = textStorage.length > 0
        if promptLabel.isHidden != hidden { promptLabel.isHidden = hidden }
    }

    /// VoiceOver reads the placeholder as the empty field's value, as it does a system field's.
    override var accessibilityValue: String? {
        get { textStorage.length == 0 ? prompt : super.accessibilityValue }
        set { super.accessibilityValue = newValue }
    }

    // MARK: layout

    /// The height goes to the layout through `FieldHeight`. UIKit's own answer lays the whole text out, and it
    /// would be asked for again on every key.
    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: UIView.noIntrinsicMetric)
    }

    override func invalidateIntrinsicContentSize() {}

    override func layoutSubviews() {
        super.layoutSubviews()
        promptLabel.frame = CGRect(x: 0, y: 0, width: bounds.width, height: typing.line)
        // Below the cap nothing scrolls, yet UIKit moves the content after the caret in the moment before a new
        // line's height lands, and leaves it there: put back, or the first line stays cut off.
        if !isScrollEnabled, contentOffset != .zero { contentOffset = .zero }
        if ComposerHeight.moved(from: Double(laidWidth), to: Double(bounds.width)) {
            laidWidth = bounds.width
            onMeasure?()
        }
        // Only an edit or the turn into scrolling asks for this: a person's own scroll is left where it is.
        if caretWaits {
            caretWaits = false
            scrollCaretToVisible()
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        onWindow?()
    }

    // MARK: scrolling past the cap

    /// Past the cap the view scrolls, bounces and shows where it is; under it, none of the three.
    func scrolls(_ on: Bool) {
        isScrollEnabled = on
        alwaysBounceVertical = on
        showsVerticalScrollIndicator = on
        if !on { caretWaits = false }
    }

    /// The content reaches the last line, the empty one after a closing line break included, so a drag down
    /// and back up passes every line.
    func fitContent() {
        openContainer()
        let manager = layoutManager
        manager.ensureLayout(for: textContainer)
        var bottom = manager.usedRect(for: textContainer).maxY
        if manager.extraLineFragmentTextContainer != nil { bottom = max(bottom, manager.extraLineFragmentRect.maxY) }
        let needed = (bottom + textContainerInset.top + textContainerInset.bottom).rounded(.up)
        if contentSize.height < needed || contentSize.width != bounds.width {
            contentSize = CGSize(width: bounds.width, height: max(needed, contentSize.height))
        }
    }

    /// The caret's line brought into sight at the next layout, while the view scrolls.
    func revealCaret() {
        guard isScrollEnabled else { return }
        caretWaits = true
        setNeedsLayout()
    }

    /// The caret's line in sight with a little room around it; a caret at the very end shows the bottom, where
    /// a closing line break's empty line has no caret rect of its own yet.
    private func scrollCaretToVisible() {
        guard isScrollEnabled, bounds.height > 0 else { return }
        fitContent()
        let content = Double(contentSize.height), viewport = Double(bounds.height), offset = Double(contentOffset.y)
        let target: Double?
        if selectedRange.location >= textStorage.length {
            target = ComposerHeight.endOffset(offset: offset, viewport: viewport, content: content)
        } else if let end = selectedTextRange?.end {
            let caret = caretRect(for: end)
            guard caret.minY.isFinite, caret.maxY.isFinite else { return }
            target = ComposerHeight.caretOffset(caretTop: Double(caret.minY), caretBottom: Double(caret.maxY), offset: offset,
                                                viewport: viewport, content: content, margin: Double(typing.line) / 4)
        } else {
            return
        }
        guard let target else { return }
        setContentOffset(CGPoint(x: contentOffset.x, y: CGFloat(target)), animated: false)
    }

    /// The container is as tall as any text: UIKit sets it to the view's height while the view does not scroll,
    /// and a container two lines tall lays out two lines however many were typed.
    private func openContainer() {
        let width = bounds.width
        if textContainer.size.height < CGFloat.greatestFiniteMagnitude || (width > 0 && textContainer.size.width != width) {
            textContainer.size = CGSize(width: width > 0 ? width : textContainer.size.width, height: CGFloat.greatestFiniteMagnitude)
        }
    }

    /// The lines the text is laid out in, counted no further than one past `cap`, and the bottom of the last one
    /// shown. The whole text is laid out first, in a container as tall as any text, so a line past the view's
    /// own height is counted and the content can reach it.
    func lines(upTo cap: Int) -> (count: Int, bottom: CGFloat) {
        openContainer()
        let manager = layoutManager
        manager.ensureLayout(for: textContainer)
        var count = 0
        var bottom: CGFloat = 0
        manager.enumerateLineFragments(forGlyphRange: NSRange(location: 0, length: manager.numberOfGlyphs)) { rect, _, _, _, stop in
            count += 1
            if count <= cap { bottom = rect.maxY } else { stop.pointee = true }
        }
        // A text that ends on a line break has one more line, empty, for the caret.
        if count <= cap, manager.extraLineFragmentTextContainer != nil {
            count += 1
            if count <= cap { bottom = max(bottom, manager.extraLineFragmentRect.maxY) }
        }
        return (max(count, 1), bottom)
    }

    // MARK: drops and pastes

    /// A chip's drag is not the field's: refused here, UIKit offers it to the box under the field.
    override func canPaste(_ itemProviders: [NSItemProvider]) -> Bool {
        !FieldDrop.chip(itemProviders) && super.canPaste(itemProviders)
    }

    /// Paste is offered for a copied picture too, where the box takes one: the system's text view offers it for words.
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), onPictures != nil, UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    /// A copied picture goes to the box as a pick of the library's does. Words copied with a picture (a table, a web
    /// page) are pasted as words.
    override func paste(_ sender: Any?) {
        let board = UIPasteboard.general
        guard let onPictures, board.hasImages, !board.hasStrings else { return super.paste(sender) }
        onPictures(board.itemProviders.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) })
    }

    // MARK: the composer's keys

    /// Return or Escape among the presses; nil for every other key.
    private func composerKey(_ presses: Set<UIPress>) -> UIKey? {
        presses.lazy.compactMap(\.key).first { $0.keyCode == .keyboardReturnOrEnter || $0.keyCode == .keyboardEscape }
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if let key = composerKey(presses), let onKey {
            let phase: DeskKeys.KeyPhase = down.contains(key.keyCode) ? .repeat : .down
            down.insert(key.keyCode)
            if onKey(key, phase) {
                took.insert(key.keyCode)
                return
            }
        }
        super.pressesBegan(presses, with: event)
    }

    override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if let key = composerKey(presses), release(key, told: true) { return }
        super.pressesEnded(presses, with: event)
    }

    override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if let key = composerKey(presses), release(key, told: false) { return }
        super.pressesCancelled(presses, with: event)
    }

    /// The key came up: true when the composer took it going down, so the system, which never saw it go down,
    /// does not see it come up either.
    private func release(_ key: UIKey, told: Bool) -> Bool {
        down.remove(key.keyCode)
        if told { _ = onKey?(key, .up) }
        return took.remove(key.keyCode) != nil
    }

    /// The keys went: no key of the composer's is held any more, whatever came up unseen.
    @discardableResult
    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned {
            down.removeAll()
            took.removeAll()
        }
        return resigned
    }
}

private extension KeyCombo.Modifiers {
    /// The four the table names, from a hardware press; Caps Lock and the keypad's flag are left out.
    init(_ flags: UIKeyModifierFlags) {
        self = []
        if flags.contains(.control) { insert(.control) }
        if flags.contains(.alternate) { insert(.option) }
        if flags.contains(.shift) { insert(.shift) }
        if flags.contains(.command) { insert(.command) }
    }
}
