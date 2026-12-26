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

/// A page or a list on its way for the first time: its rows laid out from a sample at the top, where they land, drawn
/// as bones on the page's ground. Never a spinner in the middle.
struct PageBones: View {
    let label: String
    var rows = 5

    var body: some View {
        Bones(label: label) {
            VStack(spacing: 0) {
                ForEach(0..<rows, id: \.self) { _ in LineRow.sample.padding(.vertical, Layout.rowVertical) }
            }
            .padding(.horizontal, Layout.textEdge)
        }
        .allowsHitTesting(false)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .tcGround()
    }
}

/// The job a row is of, at its trailing edge while rows of several jobs stand together: its dot, then its name in the
/// stamp step. The row's label says it first to VoiceOver.
struct JobMark: View {
    /// The name's widest at the default text size: a long one gives up its tail, never the row's words.
    @ScaledMetric(relativeTo: .caption2) private var widest: CGFloat = 116
    let name: String
    let sector: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            SectorDot(sector: sector, size: Layout.dotSize)
            Text(name).textStep(.stamp).lineLimit(1)
        }
        .frame(maxWidth: widest, alignment: .trailing)
        .fixedSize(horizontal: true, vertical: false)
        .accessibilityHidden(true)
    }
}

extension ClientRegistry {
    /// Each sector's job by its own name, whichever computer holds it.
    var jobNames: [String: String] {
        let jobs = ordered.filter(\.work.isOn).flatMap { LifeReach.jobs(environmentId: $0.environment.id, workspaces: $0.workspaces) }
        return Dictionary(jobs.map { ($0.sector, $0.name) }, uniquingKeysWith: { first, _ in first })
    }
}

/// A list section's heading led by a job's dot: the kit's `SectionHeader` recipe (the heading step, 24 pt above and 8
/// below, opaque on the column's ground so rows pass under it when it pins) with the dot it has no slot for.
struct DotHeading: View {
    let title: String
    let sector: String?
    @Environment(\.columnGround) private var ground
    /// The list's own gap above a section (`tcList`): the heading pads the rest of `headingAbove`, as `SectionHeader`.
    @Environment(\.listSectionGap) private var sectionGap

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.tagGap) {
            SectorDot(sector: sector, size: Layout.dotSize)
            Text(title).textStep(.heading).lineLimit(1)
        }
        .padding(.horizontal, Layout.textEdge)
        .padding(.top, Layout.headingAbove - sectionGap)
        .padding(.bottom, Layout.headingBelow)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ground.color)
        .listRowInsets(EdgeInsets())
        .textCase(nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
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
    /// The Outbox's own glyph, the desktop's Outbox mark: Home's row, the empty list. A name, for the
    /// places that keep names; `outboxIcon` draws it.
    static let outbox = Icon.tcOutbox.rawValue
    static let outboxIcon = Icon.tcOutbox

    /// What a held act does, as one glyph.
    static func icon(_ kind: OutboxItem.Kind) -> Icon {
        Icon(named: of(kind))
    }

    /// What a held act does, as one glyph's name (`Icon`'s raw value).
    static func of(_ kind: OutboxItem.Kind) -> String {
        switch kind {
        case .mailSend, .officeMailSend: "envelope"
        case .calendarOp, .officeCalendarOp, .meetPublish: "calendar"
        case .teamsPost: "bubble.left.and.text.bubble.right"
        case .chatReply: "bubble.left"
        case .shareGuestLink: "link"
        case .shareGoogle: "person.2"
        case .formPublish, .msformMake, .msformPublish, .msformMove: "list.bullet.rectangle"
        case .frameioPost: "film"
        case .portalSubmit: "globe"
        case .computerAct: "macwindow"
        case .addonCall: "puzzlepiece.extension"
        case .officeEdit, .googleEdit: "doc.text"
        case .fileAct: "doc"
        case .unknown: outbox
        }
    }
}

extension EnvironmentClient {
    /// A Work workspace's name and sector on this host, or Chats, for what belongs to no job (nil id).
    func workPlace(_ workspaceId: String?) -> (name: String, sector: String?) {
        guard let workspaceId, workspaceId != OutboxModel.workChatsKey, let workspace = workspaces.first(where: { $0.id == workspaceId }) else { return (OutboxModel.chatsName, nil) }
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
    /// A form's field as a list row (Work's sheets that were `Form`s): the kit's field edge (the accent edge while
    /// `focused`), a row's breath above and below it, the house row with no rule.
    func workFieldRow(focused: Bool? = nil) -> some View {
        tcField(focused: focused).padding(.vertical, Layout.rowVertical).tcRow()
    }

    /// A text action in a row (Undo, Remove): the word keeps its size, the hit area reaches 44 pt.
    func rowActionHit() -> some View {
        frame(minWidth: Layout.rowHeight, minHeight: Layout.rowHeight).contentShape(Rectangle())
    }
}
