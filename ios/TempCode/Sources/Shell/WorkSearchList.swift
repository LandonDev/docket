import SwiftUI
import TempCodeClient
import TempCodeContract

/// The Search tab's Work scope (docs/IOS-DESIGN.md "Search"): the rows
/// `WorkSearchRun` makes of every Work host's answers, under kind headings in
/// the desktop's order. A row whose thing has a place on the phone opens it
/// there and tells the hit's host, for Recent; a kind with no phone place is
/// shown and is not a button. Nothing here animates on a keystroke.
struct WorkSearchRows: View {
    @Environment(AppModel.self) private var model
    @Environment(ShellNavigator.self) private var navigator
    let run: WorkSearchRun
    let rows: [WorkSearchModel.Row]
    /// Rows of more than one job stand together, so each says its job.
    let mixed: Bool
    /// "All mail for …": the search held to one kind.
    let narrow: (String) -> Void
    /// The file being seated in its job's Files pane, by its key: its row's spinner.
    @Binding var opening: String?
    @Binding var failure: String?

    var body: some View {
        // With nothing found the empty screen says the causes; the list says them no second time.
        let causesSpoken = WorkSearchModel.emptyCauses(rows) != nil
        ForEach(rows) { row in
            switch row {
            case .heading(_, let label):
                SectionHeader(label) { EmptyView() }
                    .listRowInsets(EdgeInsets())
                    .tcRow()
            case .hit(let id, let hit, let host):
                hitRow(hit, host: host, id: id)
                    .tcRow()
            case .all(_, let kind, let label):
                Button { narrow(kind) } label: {
                    Text(label)
                        .textStep(.meta, weight: .medium, tint: Tint.link)
                        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.pressable)
                // The row's one fill: pressed, selected, the keys' mark or the pointer's (Desk/RowHover.swift), the iPad's alone.
                .deskRow(row.id)
                .tcRow()
            case .widen:
                // The phone's Work scope is never held to one job, so it never offers to widen.
                EmptyView()
            case .note(_, let text, let cause):
                if cause, !causesSpoken {
                    CauseRow(text: text)
                        .tcRow()
                }
            }
        }
    }

    @ViewBuilder
    private func hitRow(_ hit: WorkSearchHit, host: String, id: String) -> some View {
        let client = model.registry.client(host)
        let place = mixed ? client?.workPlace(hit.workspaceId) : nil
        let label = WorkHitRow(hit: hit, query: run.model.text, place: place, opening: opening == hit.key)
        if let target = WorkSearchTarget.of(hit, environmentId: host), let client {
            Button { open(target, hit: hit, client: client) } label: { label }
                .buttonStyle(.pressable)
                .deskRow(id)
                .disabled(opening != nil)
        } else {
            label
        }
    }

    /// Opens the hit in its place and tells its host, never waited on. A file is seated first, its row's spinner
    /// standing while the host makes the item; the host's own words if it cannot.
    private func open(_ target: WorkSearchTarget, hit: WorkSearchHit, client: EnvironmentClient) {
        Task { await client.work.searchOpened(hit) }
        switch target {
        case .route(let route):
            navigator.open(route)
        case .file(let environmentId, let workspaceId, let ref, let name, let key):
            opening = hit.key
            Task {
                defer { opening = nil }
                do {
                    let item = try await client.work.openFound(workspaceId: workspaceId, ref: ref, name: name, key: key)
                    client.work.canvas.warmTicket(item)
                    navigator.open(.file(environmentId: environmentId, item: item, sessionId: nil))
                } catch {
                    failure = ActionError.wrap(error).message
                }
            }
        }
    }

    // The iPad's list keys (Desk/ListKeys.swift): the same acts for a marked row, reached from SearchView, which holds
    // the bindings; the phone's tap keeps its own path above.

    /// A row the list's keys walk (the iPad's): a hit that opens somewhere, or "All … for", as their taps act.
    static func takesKeys(_ row: WorkSearchModel.Row, registry: ClientRegistry) -> Bool {
        switch row {
        case .hit(_, let hit, let host): WorkSearchTarget.of(hit, environmentId: host) != nil && registry.client(host) != nil
        case .all: true
        default: false
        }
    }

    /// The row's own action for Return on a marked row: the hit's open, or the kind's narrowing.
    @MainActor
    static func act(_ row: WorkSearchModel.Row, registry: ClientRegistry, navigator: ShellNavigator, narrow: (String) -> Void, opening: Binding<String?>, failure: Binding<String?>) {
        switch row {
        case .hit(_, let hit, let host):
            guard opening.wrappedValue == nil, let target = WorkSearchTarget.of(hit, environmentId: host), let client = registry.client(host) else { return }
            open(target, hit: hit, client: client, navigator: navigator, opening: opening, failure: failure)
        case .all(_, let kind, _): narrow(kind)
        default: break
        }
    }

    /// `open` above for a marked row: the same steps over bindings.
    @MainActor
    private static func open(_ target: WorkSearchTarget, hit: WorkSearchHit, client: EnvironmentClient, navigator: ShellNavigator, opening: Binding<String?>, failure: Binding<String?>) {
        Task { await client.work.searchOpened(hit) }
        switch target {
        case .route(let route):
            navigator.open(route)
        case .file(let environmentId, let workspaceId, let ref, let name, let key):
            opening.wrappedValue = hit.key
            Task {
                defer { opening.wrappedValue = nil }
                do {
                    let item = try await client.work.openFound(workspaceId: workspaceId, ref: ref, name: name, key: key)
                    client.work.canvas.warmTicket(item)
                    navigator.open(.file(environmentId: environmentId, item: item, sessionId: nil))
                } catch {
                    failure.wrappedValue = ActionError.wrap(error).message
                }
            }
        }
    }
}

/// One found thing: its kind's glyph, its title, its one fact (the matched words in weight, else the host's
/// muted fact), and its job when several stand together. VoiceOver reads the job first.
struct WorkHitRow: View {
    let hit: WorkSearchHit
    let query: String
    let place: (name: String, sector: String?)?
    let opening: Bool
    @ScaledMetric(relativeTo: .subheadline) private var glyph = Layout.glyphWidth
    @Environment(\.dynamicTypeSize) private var typeSize

    private var fact: String? { hit.snippet ?? hit.detail }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            Glyph(Self.glyph(hit.kind))
                .foregroundStyle(.secondary)
                .frame(width: glyph)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(hit.title.isEmpty ? "Untitled" : hit.title)
                    .textStep(.title)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                if let fact, !fact.isEmpty {
                    // A fact (a folder, the matched words): `Ink.muted` named outright, 4.5:1.
                    Text(MatchEmphasis.attributed(fact, matches: MatchRanges.ranges(in: fact, query: query), step: .meta))
                        .foregroundStyle(Ink.muted)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .multilineTextAlignment(.leading)
                }
                // At accessibility sizes the job's dot and name take their own line under the title, whole.
                if typeSize.isAccessibilitySize, !opening, let place {
                    job(place)
                }
            }
            Spacer(minLength: 8)
            if opening {
                ProgressView().controlSize(.small)
            } else if !typeSize.isAccessibilitySize, let place {
                job(place)
                    .layoutPriority(-1)
            }
        }
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([place?.name, hit.title, fact].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityValue(opening ? "Opening" : "")
    }

    /// The job a hit belongs to: its sector's dot beside its name.
    private func job(_ place: (name: String, sector: String?)) -> some View {
        HStack(spacing: Layout.tagGap) {
            SectorDot(sector: place.sector)
            Text(place.name)
                .textStep(.stamp)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
        }
    }

    /// One glyph a kind, the same as the place it opens in where there is one; a held thing is the Outbox's mark.
    static func glyph(_ kind: String) -> Icon {
        switch kind {
        case "person": .personCropCircle
        case "mail": .envelope
        case "message": .bubbleLeft
        case "chat": .bubbleLeftAndBubbleRight
        case "task", "card": .checkmarkCircle
        case "event": .calendar
        case "file": .doc
        case "doc": .docText
        case "project": .squareStack
        case "thread": .textBubble
        case "held": .tcOutbox
        case "routine": .clockArrowCirclepath
        case "money", "receipt": .dollarsignCircle
        case "msform": .listBulletRectangle
        default: .squareOnSquare
        }
    }
}
