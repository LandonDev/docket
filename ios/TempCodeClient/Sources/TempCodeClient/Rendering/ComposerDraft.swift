import Foundation
import Observation

/// What the person has typed into a composer, kept where one small view
/// reads it. The text was the bar's own state, so every key ran the whole
/// bar: the box, the button, the row under it. Here the field alone reads
/// `text`, and everything else reads `hasContent`, which is assigned only
/// when it flips: a key that leaves the box neither newly empty nor newly
/// filled runs nothing outside the field.
///
/// The field's setter hands over what the system gave it, verbatim and at
/// once (`type`, or `typeFromField` from a text view that holds its own
/// words): nothing is deferred, normalised or written back, so an input
/// method's marked text and a dictation survive. Every other write is a
/// named one: the click's `clear`, a refusal's `restore`, a proof's `seed`,
/// a pick's `takeMention`. Only the field's own write is a person's edit
/// (`onEdit`).
///
/// A text view keeps its own copy of the words, so it must hear of a named
/// write and of nothing else: `revision` counts the named writes alone. The
/// thread's field reads it and never reads `text` in a body, so a key runs no
/// body at all there (ComposerTextView.swift).
@MainActor @Observable
public final class ComposerDraft {
    public private(set) var text = ""
    /// How many writes came from outside the field (`clear`, `restore`, `seed`, `takeMention`): a field that holds
    /// its own text takes the draft's when this moves. A key never moves it.
    public private(set) var revision = 0
    /// The box holds something a send would send: not empty, and not white space alone.
    public private(set) var hasContent = false
    /// The words after an `@` the box ends on (`MentionTrigger`), nil when it ends on none: assigned only when they
    /// change, so outside the field only the `@` list's own view runs for a key typed after the `@`.
    public private(set) var mention: String?
    /// A person edited the text (the field's setter, and nothing else).
    @ObservationIgnored public var onEdit: (@MainActor () -> Void)?

    public init() {}

    /// The field's own echo of a key, a paste, a dictation.
    public func type(_ new: String) {
        store(new)
        onEdit?()
    }

    /// The same echo from a text view that already shows `new` (its delegate's `textViewDidChange`): the words are
    /// taken as they are, with no compare against the old ones, and `revision` stays, so nothing writes them back
    /// into the view they came from.
    public func typeFromField(_ new: String) {
        text = new
        flags(for: new)
        onEdit?()
    }

    /// The send took the words: the box is empty at the click.
    public func clear() {
        name("")
    }

    /// A refused send gives its words back over what was typed meanwhile:
    /// the sent text first, the later words after a blank line
    /// (`ProjectDraft.restoring`'s rule, for every composer).
    public func restore(_ sent: String) {
        name(Self.restored(sent: sent, later: text))
    }

    /// Text put in the box as if typed (a proof's draft, a restored draft).
    public func seed(_ text: String) {
        name(text)
    }

    /// A pick in the `@` list: the typed `@words` leave the box, and what was typed before them stays.
    public func takeMention() {
        name(MentionTrigger.removing(from: text))
    }

    /// What a send sends: the text with the white space around it gone.
    public var trimmed: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A named write: the words, and the count a text view reads to know they are not its own.
    private func name(_ new: String) {
        store(new)
        revision += 1
    }

    private func store(_ new: String) {
        if new != text { text = new }
        flags(for: new)
    }

    /// What the views outside the field read, each assigned only when it changes.
    private func flags(for new: String) {
        let content = Self.hasContent(new)
        if content != hasContent { hasContent = content }
        let query = MentionTrigger.query(in: new)
        if query != mention { mention = query }
    }

    /// The send's own test, stopped at the first scalar that is no white
    /// space: a box of newlines, tabs or ideographic spaces has no content.
    public static func hasContent(_ text: String) -> Bool {
        text.unicodeScalars.contains { !CharacterSet.whitespacesAndNewlines.contains($0) }
    }

    public static func restored(sent: String, later: String) -> String {
        later.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? sent : sent + "\n\n" + later
    }
}
