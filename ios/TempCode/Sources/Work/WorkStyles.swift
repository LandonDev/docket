import SwiftUI
import TempCodeClient
import TempCodeContract

/// Work's few drawing tokens (docs/IOS-DESIGN.md, "Work on the phone"): the
/// six sector hues (`SectorTint`), used only for a Work workspace's dot and the Outbox's
/// bands, and the glyph of each kind of held act.
extension Tint {
    /// A sector's hue, the desktop's `--sector-*` (any other key draws the quiet ink).
    static func sector(_ key: String?) -> Color {
        SectorTint.of(key)
    }
}

/// A Work workspace's sector, as one 8 pt dot. It leads a Work workspace's
/// row in the 28 pt mark slot and an Outbox band's title; it is never a tile.
/// It grows with the text, up to 14 pt, so at accessibility sizes it is not a
/// speck beside a three-line title (IOS-DESIGN "Large text").
struct SectorDot: View {
    let sector: String?
    var size: CGFloat = 8
    @ScaledMetric(relativeTo: .footnote) private var scale: CGFloat = 1

    var body: some View {
        let side = max(size, min(size * scale, 14))
        Circle()
            .fill(Tint.sector(sector))
            .frame(width: side, height: side)
            .accessibilityHidden(true)
    }
}

/// The mark column, its mark centred on the first line of a title-step text: a hidden line of that step
/// gives the column the title's first baseline and its line's height. A row that uses it aligns on
/// `.firstTextBaseline` and puts its separator back at the title (`separatorAtTextEdge`), since the hidden
/// line is the row's first text.
struct FirstLineMark<Mark: View>: View {
    @ViewBuilder let mark: Mark

    var body: some View {
        ZStack {
            Text(verbatim: "A").textStep(.title).hidden()
            mark
        }
        .frame(width: Layout.glyphWidth + Layout.markWidth)
    }
}

enum WorkGlyph {
    /// The Outbox's own glyph: Home's row, the empty list.
    static let outbox = "paperplane"

    /// What a held act does, as one SF Symbol.
    static func of(_ kind: OutboxItem.Kind) -> String {
        switch kind {
        case .mailSend, .officeMailSend: "envelope"
        case .calendarOp, .officeCalendarOp: "calendar"
        case .teamsPost: "bubble.left.and.text.bubble.right"
        case .chatReply: "bubble.left"
        case .shareGuestLink: "link"
        case .shareGoogle: "person.2"
        case .formPublish, .msformMake, .msformPublish: "list.bullet.rectangle"
        case .frameioPost: "film"
        case .portalSubmit: "globe"
        case .computerAct: "macwindow"
        case .addonCall: "puzzlepiece.extension"
        case .officeEdit, .googleEdit: "doc.text"
        case .fileAct: "doc"
        case .unknown: "paperplane"
        }
    }
}

extension EnvironmentClient {
    /// A Work workspace's name and sector on this host, or Work Chats' (nil id).
    func workPlace(_ workspaceId: String?) -> (name: String, sector: String?) {
        guard let workspaceId, workspaceId != OutboxModel.workChatsKey, let workspace = workspaces.first(where: { $0.id == workspaceId }) else { return ("Work Chats", nil) }
        return (workspace.name, workspace.sector)
    }
}

/// "9:12 AM" today, "Nov 18" before.
enum HeldTime {
    static func of(_ ms: Int, now: Date = .now) -> String {
        let date = Date(timeIntervalSince1970: Double(ms) / 1000)
        return Calendar.current.isDate(date, inSameDayAs: now)
            ? date.formatted(date: .omitted, time: .shortened)
            : date.formatted(.dateTime.month(.abbreviated).day())
    }
}

extension View {
    /// A text action in a row (Undo, Remove): the word keeps its size, the hit area reaches 44 pt.
    func rowActionHit() -> some View {
        frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight).contentShape(Rectangle())
    }
}
