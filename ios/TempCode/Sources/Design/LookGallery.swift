#if DEBUG
import SwiftUI
import TempCodeClient
import TempCodeContract

/// DEBUG only: the look gallery, opened over everything with
/// `TC_TEST_ROUTE=look`, one page a shot picked by `TC_TEST_SEGMENT`
/// (scripts/ios-sim-proof.sh's `look` set):
/// - `system` (the default): the system's own controls under the neutral
///   tint (a slider, a stepper, the two date pickers, a switch, a field's
///   caret, a menu with its tick, an alert, a tab bar and bar buttons) and
///   the spinner at each control size. UITests/LookTests.swift opens the
///   menu and the alert.
/// - `buttons`: every `tcButton` kind at rest, held, disabled and busy, the
///   floating ones over content, `PillButton`, `WideButton`, `TCSegmented`.
/// - `rows`: headings, bare and ruled rows at rest and held, the chosen row
///   on the sidebar's ground, `PageRow`'s three forms, groups, a field.
/// - `marks`: the status table, the type and role glyphs, the glyph sizes.
/// - `waits`: bones from a sample and a block, both empty states, a toast.
/// - `icons`, `icons-2`: the whole icon set, half a page each.
struct LookGallery: View {
    static let page = ProcessInfo.processInfo.environment["TC_TEST_SEGMENT"].flatMap { $0.isEmpty ? nil : $0 } ?? "system"

    var body: some View {
        TabView {
            Tab("Look", image: Icon.squareGrid2x2.assetName) {
                NavigationStack {
                    LookPage(page: Self.page)
                        .navigationTitle("Look")
                        .tcTitle("Look")
                        .toolbar {
                            // The system's bar buttons with our glyphs.
                            ToolbarItem(placement: .topBarLeading) {
                                Button("Settings", icon: .gearshape) {}
                            }
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Flag", icon: .flagCheckered) {}
                            }
                            // A bar control that chose the current view: the chosen disc behind its glyph.
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Waiting on", icon: .hourglass) {}
                                    .labelStyle(.iconOnly)
                                    .tcChosen(true)
                            }
                            // A text button that cannot act: it must draw at the disabled step (taste round 3).
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Save") {}
                                    .disabled(true)
                                    .accessibilityIdentifier("look-save-disabled")
                            }
                        }
                }
            }
            Tab("Other", image: Icon.tray.assetName) {
                Text("Other")
            }
        }
        .accessibilityIdentifier("look-gallery")
    }
}

private struct LookPage: View {
    let page: String

    var body: some View {
        switch page {
        case "buttons": ButtonsPage()
        case "rows": RowsPage()
        case "marks": MarksPage()
        case "waits": WaitsPage()
        case "icons": IconsPage(half: 0)
        case "icons-2": IconsPage(half: 1)
        default: SystemPage()
        }
    }
}

/// The system's controls under the neutral tint (F1's page, kept for LookTests).
private struct SystemPage: View {
    @State private var level = 0.4
    @State private var count = 3
    @State private var day = Date(timeIntervalSince1970: 1_795_000_000)
    @State private var on = true
    @State private var text = "Caret here"
    @State private var choice = "Two"
    @State private var alert = false
    @FocusState private var focused: Bool

    var body: some View {
        List {
            Section {
                Slider(value: $level).tcRow(.ruled)
                Slider(value: $level).tint(Tint.accent).tcRow(.ruled)
                Stepper("Count \(count)", value: $count).tcRow(.ruled)
                DatePicker("Day", selection: $day, displayedComponents: .date).tcRow(.ruled)
                PageRow("Switch", detail: "The system's switch, tinted neutral") {
                    Toggle("Switch", isOn: $on).labelsHidden()
                }
                .tcRow(.ruled)
                TextField("Field", text: $text)
                    .focused($focused)
                    .tcField(focused: focused)
                    .accessibilityIdentifier("look-field")
                    .tcRow()
                Picker("Menu", selection: $choice) {
                    ForEach(["One", "Two", "Three"], id: \.self) { Text($0) }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("look-menu")
                .tcRow(.ruled)
                Button("Show an alert") { alert = true }
                    .tcButton(.secondary)
                    .accessibilityIdentifier("look-alert")
                    .tcRow()
                // A plain system button and a menu row that cannot act: both at the disabled step.
                HStack(spacing: Layout.textEdge) {
                    Button("Post") {}.disabled(true)
                    Button("Post") {}
                    Menu("Sort") {
                        Button("Newest") {}
                        Button("Oldest") {}.disabled(true)
                    }
                }
                .tcRow()
            } header: {
                SectionHeader("Controls")
            }
            Section {
                ForEach([ControlSize.mini, .small, .regular, .large], id: \.self) { size in
                    // The kit's spinner beside the system's, each in its bounds, so the footprints compare.
                    HStack(spacing: Layout.textEdge) {
                        ProgressView().controlSize(size).border(Edge.input)
                        ProgressView().progressViewStyle(.circular).controlSize(size).border(Edge.input)
                        ProgressView().controlSize(size).tint(Tint.success)
                        Text(String(describing: size)).textStep(.meta)
                    }
                    .tcRow()
                }
                ProgressView(value: 0.4).tcRow()
            } header: {
                SectionHeader("Spinner beside the system's")
            }
            Section {
                // The system's own buttons under the neutral tint, beside the kit's, for the proof to compare.
                TCButtonRow {
                    Button("Prominent") {}.foregroundStyle(Tint.primaryInk).buttonStyle(.borderedProminent)
                    Button("Bordered") {}.buttonStyle(.bordered)
                    Button("Kit") {}.tcButton(.primary, size: .small)
                }
                .tcRow()
                TCButtonRow {
                    Button("Glass") {}.buttonStyle(.glass)
                    Button("Prominent") {}.foregroundStyle(Tint.primaryInk).buttonStyle(.glassProminent)
                    Button("Kit") {}.tcButton(.floating(.primary), size: .small)
                }
                .tcRow()
                HStack(spacing: Layout.rowGap) {
                    Text("Accent words").foregroundStyle(Color.accentColor)
                    Text("Tint.accent").foregroundStyle(Tint.accent)
                    Text("Tint.link").foregroundStyle(Tint.link)
                }
                .tcRow()
            } header: {
                SectionHeader("The system's buttons beside the kit's")
            }
            Section {
                DatePicker("Day", selection: $day, displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .tcRow()
            } header: {
                SectionHeader("Graphical date")
            }
        }
        .tcList()
        .alert("An alert", isPresented: $alert) {
            Button("Delete", role: .destructive) {}
            Button("Keep") {}
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its words and buttons under the neutral tint.")
        }
    }
}

private enum LookScope: Hashable { case all, unread, mine }

private struct ButtonsPage: View {
    @State private var scope = LookScope.all
    private let kinds: [(TCButtonKind, String)] = [(.primary, "Primary"), (.secondary, "Secondary"), (.destructive, "Delete"), (.ghost, "Ghost")]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Layout.textEdge) {
                GroupHeader("In content: rest, held, disabled")
                ForEach(kinds.indices, id: \.self) { i in
                    let kind = kinds[i].0
                    let words = kinds[i].1
                    TCButtonRow {
                        Button(words) {}.tcButton(kind)
                        TCButtonBody(kind: kind, pressed: true) { Text(words) }
                        Button(words) {}.tcButton(kind).disabled(true)
                    }
                    TCButtonRow {
                        Button(words) {}.tcButton(kind, size: .small)
                        TCButtonBody(kind: kind, size: .small, pressed: true) { Text(words) }
                        Button(words) {}.tcButton(kind, size: .small).disabled(true)
                    }
                }
                GroupHeader("Full width, busy")
                WideButton("Approve", icon: .checkmark, prominent: true) {}
                WideButton("Approve", prominent: true, busy: true) {}
                WideButton("Deny") {}
                WideButton("Discard", prominent: true, danger: true) {}
                GroupHeader("Pills")
                TCButtonRow {
                    PillButton("Retry", icon: .arrowClockwise) {}
                    PillButton("Continue", tint: Tint.primary) {}
                    PillButton("Stop", tint: Tint.destructive) {}
                }
                GroupHeader("Segmented")
                TCSegmented("Scope", selection: $scope, options: [(.all, "All"), (.unread, "Unread"), (.mine, "Mine")])
                GroupHeader("Floating, over content")
                ZStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: ButtonMetrics.glyphGap) {
                        ForEach(0..<6, id: \.self) { n in
                            Text("Content scrolls under what floats, line \(n + 1).").textStep(.title)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Layout.textEdge)
                    .tcGroup()
                    TCButtonRow {
                        Button("Cancel") {}.tcButton(.floating(.plain))
                        Button("Discard") {}.tcButton(.floating(.destructive))
                        Button("Send") {}.tcButton(.floating(.primary), fill: true)
                    }
                    .padding(Layout.washInset)
                }
                TCButtonRow {
                    Button("Small") {}.tcButton(.floating(.plain), size: .small)
                    Button("Small") {}.tcButton(.floating(.primary), size: .small)
                    Button("Off") {}.tcButton(.floating(.primary), size: .small).disabled(true)
                }
            }
            .padding(.horizontal, Layout.textEdge)
            .padding(.bottom, Layout.emptyPadding)
        }
        .tcGround()
    }
}

private struct RowsPage: View {
    @State private var on = true
    @State private var name = "Docket"

    var body: some View {
        List {
            // Our glyphs where the system draws them: a menu and a row's swipe actions (LookTests opens both).
            Section {
                Menu {
                    Button("Archive", icon: .archivebox) {}
                    Button("Pin", icon: .pin) {}
                    Button("Delete", icon: .trash, role: .destructive) {}
                } label: {
                    LookRow(title: "Open this row's menu", pressed: false)
                }
                .accessibilityIdentifier("look-glyph-menu")
                .tcRow()
                LookRow(title: "Swipe this row", pressed: false)
                    .tcRow()
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        Button("Delete", icon: .trash, role: .destructive) {}.tcSwipe(.destructive)
                        Button("Archive", icon: .archivebox) {}.tcSwipe()
                    }
                    .accessibilityIdentifier("look-swipe-row")
            } header: {
                GroupHeader("In the system's hands")
            }
            Section {
                LookRow(title: "A bare row at rest", pressed: false).tcRow()
                LookRow(title: "The same row, held", pressed: true).tcRow()
                LookRow(title: "Rows of navigation have no rules", pressed: false).tcRow()
            } header: {
                SectionHeader("docket", branch: "main", worktree: true) {
                    Glyph(.plus).foregroundStyle(Ink.muted)
                }
            }
            Section {
                LookRow(title: "Chosen, beside content", pressed: false).tcRow(.selected(true))
                LookRow(title: "Not chosen", pressed: false).tcRow(.selected(false))
            } header: {
                SectionHeader("On the sidebar's ground")
            }
            .environment(\.columnGround, .sidebar)
            Section {
                PageRow("Notify this phone", detail: "Approvals, questions, errors and finished work") {
                    Toggle("Notify this phone", isOn: $on).labelsHidden()
                }
                .tcRow(.ruled)
                PageRow("Computers", value: "5", chevron: true).tcRow(.ruled)
                PageRow("System", checked: true).tcRow(.ruled)
                PageRow("Dark", checked: false).tcRow(.ruled)
            } header: {
                GroupHeader("Settings rows")
            }
            Section {
                TextField("Name", text: $name).tcField().tcRow()
                VStack(alignment: .leading, spacing: ButtonMetrics.glyphGap) {
                    Text("A group on a page").textStep(.title)
                    Text("card, a hairline, the field corner").textStep(.meta)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Layout.textEdge)
                .tcGroup()
                .tcRow()
                VStack(alignment: .leading, spacing: ButtonMetrics.glyphGap) {
                    Text("A group on the sidebar").textStep(.title)
                    Text("sidebar-group, no edge").textStep(.meta)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Layout.textEdge)
                .tcGroup()
                .environment(\.columnGround, .sidebar)
                .padding(.vertical, Layout.washInset)
                .background(Surface.sidebar)
                .tcRow()
            } header: {
                GroupHeader("Fields and groups")
            }
        }
        .tcList()
    }
}

/// A navigation row drawn with the press as it is held or at rest.
private struct LookRow: View {
    let title: String
    let pressed: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PressFeedback(pressed: pressed) {
            HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
                StatusDot(status: .idle)
                TypeGlyph(type: .chat)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).textStep(.title)
                    // The thread row's own second line: two facts parted by the gap, stacking whole at an
                    // accessibility size, never joined with a dot.
                    ThreadRowSecondLine(line: .detail("3 of 7"), model: "claude-fable-5")
                    if typeSize.isAccessibilitySize {
                        Text("2m").textStep(.stamp)
                    }
                }
                if !typeSize.isAccessibilitySize {
                    Spacer(minLength: Layout.rowGap)
                    Text("2m").textStep(.stamp)
                }
            }
            .padding(.vertical, Layout.rowVertical)
            .frame(minHeight: Layout.rowHeight)
        }
    }
}

private struct MarksPage: View {
    private let statuses: [SessionStatus] = [.running, .starting, .waiting, .error, .paused, .queued, .stopped, .watching, .done, .idle]
    private let types: [ThreadType] = [.chat, .planning, .projectPlan, .implementation, .orchestration, .research]
    private let agents: [AgentType] = [.orchestrator, .implementer, .reviewer, .explorer]

    var body: some View {
        List {
            Section {
                ForEach(statuses, id: \.rawValue) { status in
                    HStack(spacing: Layout.rowGap) {
                        StatusDot(status: status)
                        Text(status.rawValue).textStep(.title)
                        Spacer()
                        Text(StatusMark.label(status: status)).textStep(.meta)
                    }
                    .frame(minHeight: Layout.rowHeight)
                    .tcRow(.ruled)
                }
                HStack(spacing: Layout.rowGap) {
                    StatusDot(status: .idle, planReady: true)
                    Text("plan ready").textStep(.title)
                }
                .frame(minHeight: Layout.rowHeight)
                .tcRow(.ruled)
            } header: {
                SectionHeader("The status table")
            }
            Section {
                ForEach(types.indices, id: \.self) { i in
                    HStack(spacing: Layout.rowGap) {
                        TypeGlyph(type: types[i])
                        Text(types[i].label).textStep(.title)
                    }
                    .frame(minHeight: Layout.rowHeight)
                    .tcRow(.ruled)
                }
                ForEach(agents.indices, id: \.self) { i in
                    HStack(spacing: Layout.rowGap) {
                        AgentGlyph(type: agents[i])
                        Text(agents[i].label).textStep(.title)
                    }
                    .frame(minHeight: Layout.rowHeight)
                    .tcRow(.ruled)
                }
                HStack(spacing: Layout.rowGap) {
                    HostMark(host: .github).frame(width: GlyphMetrics.row, height: GlyphMetrics.row)
                    HostMark(host: .gitlab).frame(width: GlyphMetrics.row, height: GlyphMetrics.row)
                    HostMark(host: .bitbucket)
                    Text("Hosts").textStep(.title)
                }
                .frame(minHeight: Layout.rowHeight)
                .tcRow()
            } header: {
                SectionHeader("Types, roles, hosts")
            }
            Section {
                HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
                    Glyph(.folder)
                    Text("Row, beside a title").textStep(.title)
                }
                .tcRow()
                HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
                    MetaGlyph(.arrowTriangleBranch, label: "Branch")
                    Text("Small, beside a second line").textStep(.meta)
                }
                .tcRow()
                HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
                    Glyph(.clock, size: .card)
                    Text("Card, beside a card's line").font(.caption)
                }
                .tcRow()
                HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
                    Glyph(.tray, size: .large)
                    Text("Large, an empty state's mark").textStep(.title)
                }
                .tcRow()
                Label("A label in content", icon: .pencil)
                    .labelStyle(.tcGlyph(.small))
                    .textStep(.meta)
                    .tcRow()
            } header: {
                SectionHeader("Glyph sizes")
            }
        }
        .tcList()
    }
}

private struct WaitsPage: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                SectionHeader("Bones from a sample")
                Bones(inset: Layout.textEdge) {
                    ForEach(0..<4, id: \.self) { _ in LookRow(title: "Index the archive", pressed: false) }
                }
                SectionHeader("A block")
                Bones.block(height: Gallery.block)
                    .padding(.horizontal, Layout.textEdge)
                SectionHeader("Empty")
                EmptyState("No threads yet", icon: .bubbleLeft, detail: "Start one from the composer.")
                    .frame(height: Gallery.empty)
                EmptyState("Couldn’t load", icon: .exclamationmarkTriangle, detail: "The host did not answer.") {
                    Button("Retry") {}.tcButton(.secondary, size: .small)
                }
                .frame(height: Gallery.emptyWithAction)
                SectionHeader("A toast")
                HStack(spacing: Layout.rowGap) {
                    Text("Archived “Index the archive”").textStep(.title)
                    Spacer(minLength: Layout.rowGap)
                    Button("Undo") {}.tcButton(.ghost, size: .small)
                }
                .padding(.horizontal, ButtonMetrics.toastPadding)
                .frame(minHeight: ButtonMetrics.toast)
                .tcToast()
                .padding(.horizontal, Layout.textEdge)
            }
            .padding(.bottom, Layout.emptyPadding)
        }
        .tcGround()
    }
}

/// The gallery's own boxes.
private enum Gallery {
    static let block: CGFloat = 120
    static let empty: CGFloat = 220
    static let emptyWithAction: CGFloat = 240
}

private struct IconsPage: View {
    let half: Int
    /// Fewer, wider columns as the text grows, so no name clips.
    @ScaledMetric(relativeTo: .caption2) private var column: CGFloat = 72
    private var columns: [GridItem] { [GridItem(.adaptive(minimum: column), spacing: Layout.rowGap)] }

    private var icons: [Icon] {
        let all = Icon.allCases
        let middle = (all.count + 1) / 2
        return Array(half == 0 ? all[..<middle] : all[middle...])
    }

    var body: some View {
        ScrollView {
            LazyVGrid(columns: columns, spacing: Layout.rowGap) {
                ForEach(icons, id: \.self) { icon in
                    VStack(spacing: ButtonMetrics.segmentInset) {
                        Glyph(icon)
                        Text(icon.rawValue)
                            .font(.caption2)
                            .foregroundStyle(Ink.muted)
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                    }
                    .frame(maxWidth: .infinity, minHeight: Layout.rowHeight)
                }
            }
            .padding(Layout.textEdge)
        }
        .tcGround()
    }
}

extension View {
    /// DEBUG only: the look gallery over the root when the proof's route is `look`.
    func lookGalleryRoute(_ route: String?) -> some View {
        // A presentation starts its own styles (the spinner's among them): the cover sets the root look again.
        fullScreenCover(isPresented: .constant(route == "look")) { LookGallery().rootLook() }
    }
}
#endif
