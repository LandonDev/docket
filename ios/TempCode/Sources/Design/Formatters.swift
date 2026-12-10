import Foundation
import Synchronization

/// Dates as words, with each formatter made once. A `DateFormatter` costs an allocation and, for a template, a
/// pattern lookup of tens of microseconds; a row helper that builds one per call pays that on every fold and every
/// sort. Here each (template or pattern, locale, time zone) is built on first use and kept, and the formatting runs
/// under one lock, so any actor may call it. ISO 8601 goes through Foundation's own format styles, which are values.
nonisolated enum Formatters {
    /// `date` in a localized form from a template ("jmm", "EEE MMM d"), as `setLocalizedDateFormatFromTemplate`.
    static func string(
        _ date: Date, template: String, locale: Locale = .current, timeZone: TimeZone = .current
    ) -> String {
        with(Key(form: .template(template), locale: locale, timeZone: timeZone)) { $0.string(from: date) }
    }

    /// `date` in a fixed pattern ("yyyyMMdd_HHmmss"), read and written in the POSIX locale so it never changes with
    /// the phone's settings.
    static func string(_ date: Date, pattern: String, timeZone: TimeZone = .current) -> String {
        with(Key(form: .pattern(pattern), locale: posix, timeZone: timeZone)) { $0.string(from: date) }
    }

    /// The date a fixed pattern names, or nil.
    static func date(_ text: String, pattern: String, timeZone: TimeZone = .current) -> Date? {
        with(Key(form: .pattern(pattern), locale: posix, timeZone: timeZone)) { $0.date(from: text) }
    }

    /// An ISO 8601 instant, with or without fractional seconds ("2026-12-10T15:04:05Z", "…05.123Z").
    static func iso(_ text: String) -> Date? {
        (try? isoFraction.parse(text)) ?? (try? isoWhole.parse(text))
    }

    /// An instant as ISO 8601 in UTC, fractional seconds when asked.
    static func iso(_ date: Date, fraction: Bool = false) -> String {
        (fraction ? isoFraction : isoWhole).format(date)
    }

    private static let isoWhole = Date.ISO8601FormatStyle()
    private static let isoFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let posix = Locale(identifier: "en_US_POSIX")

    private enum Form: Hashable {
        case template(String)
        case pattern(String)
    }

    private struct Key: Hashable {
        let form: Form
        /// The phone's own locale, its 24-hour choice with it; `.current` is read at the call, so a change in
        /// Settings makes a new formatter.
        let locale: Locale
        let timeZone: TimeZone
    }

    private static let made = Mutex<[Key: DateFormatter]>([:])

    private static func with<T: Sendable>(_ key: Key, _ use: (DateFormatter) -> T) -> T {
        made.withLock { made in
            if let format = made[key] { return use(format) }
            let format = DateFormatter()
            format.locale = key.locale
            format.timeZone = key.timeZone
            switch key.form {
            case .template(let template):
                format.setLocalizedDateFormatFromTemplate(template)
            case .pattern(let pattern):
                format.calendar = Calendar(identifier: .gregorian)
                format.dateFormat = pattern
            }
            made[key] = format
            return use(format)
        }
    }
}
