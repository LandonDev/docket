import SwiftUI
import TempCodeClient
import TempCodeContract

/// Save to TempCode (docs/IOS-DESIGN.md "Save to TempCode"): what he shared, the Work workspace it goes
/// to and the folder in it, then Save. The share extension shows it as its whole sheet; the app compiles
/// it too, for its proofs. It uses the tokens alone, since an extension links none of the app's screens.
struct ShareSheetView: View {
    @Bindable var model: ShareSheetModel
    let cancel: () -> Void
    let done: () -> Void
    @State private var path: [ShareFolder] = []
    @State private var saved = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if model.picks.isEmpty {
                    EmptyState("Nothing to Save", icon: .doc, detail: model.unreadWords ?? "")
                } else if model.ordered.isEmpty {
                    EmptyState("No Jobs", icon: .folder, detail: "Turn Work on in Docket and add a job.")
                } else {
                    form
                }
            }
            .tcGround()
            .navigationTitle("Save to Docket")
            .tcTitle("Save to Docket")
            .toolbar {
                // Once Save is pressed the files are in the queue and the app sends what is left: Done alone closes.
                if model.phase == .picking && !model.picks.isEmpty {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                }
                if model.picks.isEmpty || !model.ordered.isEmpty {
                    ToolbarItem(placement: .confirmationAction) { confirm }
                }
            }
            .navigationDestination(for: ShareFolder.self) { folder in
                ShareFolderList(model: model, folder: folder, path: $path)
            }
        }
        .sensoryFeedback(.success, trigger: saved)
        .onChange(of: model.phase) { _, phase in
            guard phase == .saved else { return }
            saved += 1
            // The check is read, then the sheet closes itself.
            Task {
                try? await Task.sleep(for: ShareMetrics.closeWait)
                done()
            }
        }
        .accessibilityIdentifier("share-sheet")
    }

    private var form: some View {
        List {
            if !model.earlier.isEmpty {
                Section {
                    ForEach(model.earlier) { item in
                        ShareRefusedRow(item: item, trying: model.trying.contains(item.id), retry: { Task { await model.retry(item) } }, discard: { model.discard(item) })
                            .swipeActions(edge: .trailing) {
                                Button("Discard", icon: .trash, role: .destructive) { model.discard(item) }.tcSwipe(.destructive)
                            }
                            .tcRow()
                    }
                } header: {
                    SectionHeader("Not saved")
                }
            }
            Section {
                what
                    .padding(.vertical, Layout.rowVertical)
                    // A 16 pt break after the last refused file's retry row, so the two never run together.
                    .padding(.top, model.earlier.isEmpty ? 0 : Layout.textEdge)
                    .tcRow()
                let unread = model.unreadWords
                let refused = refusedWords
                if unread != nil || refused != nil {
                    // A file that could not be read and a refused save are failures: the failure mark, then the words in
                    // the destructive text ink.
                    VStack(alignment: .leading, spacing: 2) {
                        if let unread { ShareFailureLine(words: unread) }
                        if let refused { ShareFailureLine(words: refused) }
                    }
                    .tcRow()
                }
            }
            Section {
                ForEach(model.ordered) { target in
                    Button { model.choose(target) } label: {
                        ShareWorkspaceRow(target: target, showsHost: model.severalHosts, checked: target.id == model.target?.id)
                    }
                    .buttonStyle(.pressable)
                    .accessibilityAddTraits(target.id == model.target?.id ? .isSelected : [])
                    .accessibilityIdentifier("share-workspace")
                    .tcRow()
                }
                if case .waiting(let words) = model.phase { Text(words).textStep(.meta).tcRow() }
            } header: {
                SectionHeader("Job")
            }
            if let folder = model.folder, let target = model.target {
                Section {
                    NavigationLink(value: ShareFolder.top(name: target.workspace.folderName)) {
                        FolderLabel(name: folder.name)
                    }
                    .accessibilityIdentifier("share-folder")
                    .tcRow()
                } header: {
                    SectionHeader("Folder")
                }
            }
        }
        .tcList()
        .disabled(model.phase != .picking && model.earlier.isEmpty)
    }

    private var refusedWords: String? {
        if case .refused(let words) = model.phase { return words }
        return nil
    }

    /// One file: its picture or glyph, its name as a field, its size. Several: how many, and their pictures.
    @ViewBuilder
    private var what: some View {
        if let pick = model.picks.first, model.picks.count == 1 {
            HStack(spacing: 12) {
                PickMark(pick: pick)
                VStack(alignment: .leading, spacing: 2) {
                    if model.phase == .picking {
                        TextField("Name", text: $model.name)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("share-name")
                    } else {
                        // Locked once saving starts: read-only words in muted, an explicit ink the list's disabled
                        // dimming cannot halve, so the name reads beside the progress or the reason (4.5:1 and up).
                        Text(model.name)
                            .font(.body)
                            .foregroundStyle(Ink.muted)
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .accessibilityLabel("Name")
                            .accessibilityValue(model.name)
                            .accessibilityIdentifier("share-name")
                    }
                    Text(FilesRules.size(Int64(pick.size))).textStep(.meta).monospacedDigit()
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Text(ShareSummary.title(model.picks.map(\.kind)))
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(model.picks) { PickMark(pick: $0) }
                    }
                }
            }
        }
    }

    /// Save in its own place: the word, then a bar that follows the bytes, then a check. Done alone when
    /// nothing shared could be read.
    @ViewBuilder
    private var confirm: some View {
        if model.picks.isEmpty {
            Button("Done", action: done)
                .fontWeight(.semibold)
                .accessibilityIdentifier("share-done")
        } else {
            phaseConfirm
        }
    }

    @ViewBuilder
    private var phaseConfirm: some View {
        switch model.phase {
        case .picking:
            Button("Save") { Task { await model.save() } }
                .fontWeight(.semibold)
                .disabled(!model.canSave)
                .accessibilityIdentifier("share-save")
        case .saving(let share):
            ProgressView(value: share)
                .progressViewStyle(.linear)
                .frame(width: ShareMetrics.bar)
                .accessibilityLabel("Saving")
                .accessibilityIdentifier("share-progress")
        case .saved:
            Glyph(.checkmark, size: .large)
                .foregroundStyle(Ink.foreground)
                .transition(reduceMotion ? .opacity : .scale(scale: 0.25).combined(with: .opacity))
                .accessibilityLabel("Saved")
                .accessibilityIdentifier("share-saved")
        case .waiting, .refused:
            Button("Done", action: done)
                .fontWeight(.semibold)
                .accessibilityIdentifier("share-done")
        }
    }
}

/// One failure under the file: the small failure mark, then why, in the destructive text ink.
private struct ShareFailureLine: View {
    let words: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: ButtonMetrics.glyphGap) {
            Glyph(.exclamationmarkCircle, size: .small)
                .foregroundStyle(Tint.destructive)
                .accessibilityHidden(true)
            Text(words).textStep(.meta, tint: Tint.destructiveText)
        }
    }
}

/// The sheet's own sizes.
enum ShareMetrics {
    /// A file's picture or glyph in its row.
    static let mark: CGFloat = 44
    /// Save's progress bar, in the bar item's place.
    static let bar: CGFloat = 56
    /// How long the check shows before the sheet closes itself.
    static let closeWait: Duration = .milliseconds(700)
}

/// A workspace row: its sector's dot, its name, its host's when there are several, and a check on the chosen.
private struct ShareWorkspaceRow: View {
    let target: ShareTargets.Target
    let showsHost: Bool
    let checked: Bool
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        HStack(spacing: ButtonMetrics.glyphGap) {
            // The job's dot is identity: directly beside its name, not in a mark slot.
            SectorDot(sector: target.workspace.sector)
            VStack(alignment: .leading, spacing: 2) {
                // An ink, not the button's tint: the row reads in foreground, and in muted with the rest while it saves.
                Text(target.workspace.name).textStep(.title, tint: isEnabled ? Ink.foreground : Ink.muted)
                if showsHost { Text(target.host.name).textStep(.meta) }
            }
            Spacer(minLength: 8)
            // The chosen job: the tick at the end, as a choice row's (`PageRow(checked:)`).
            if checked {
                Glyph(.checkmark)
                    .foregroundStyle(Ink.foreground)
                    .accessibilityHidden(true)
            }
        }
        .frame(minHeight: Layout.rowHeight)
        .contentShape(Rectangle())
    }
}

/// A folder's row: the glyph in the folder kind's tint, as the Files screen's rows have it.
private struct FolderLabel: View {
    let name: String

    var body: some View {
        HStack(spacing: Layout.rowGap) {
            Glyph(.folder)
                .foregroundStyle(KindTint.folder)
                .frame(width: Layout.glyphWidth)
                .accessibilityHidden(true)
            Text(name).textStep(.title)
        }
        .frame(minHeight: Layout.rowHeight)
    }
}

/// A file's picture, or the glyph of what it is.
private struct PickMark: View {
    let pick: SharePick

    var body: some View {
        Group {
            if let thumbnail = pick.thumbnail {
                Image(uiImage: thumbnail).resizable().scaledToFill()
            } else {
                Glyph(pick.kind == .video ? .film : pick.kind == .photo ? .photo : .doc, size: .large)
                    .foregroundStyle(pick.kind == .video ? KindTint.video : pick.kind == .photo ? KindTint.image : Ink.muted)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Surface.muted)
            }
        }
        .frame(width: ShareMetrics.mark, height: ShareMetrics.mark)
        .clipShape(RoundedRectangle.rowCorner)
        .accessibilityHidden(true)
    }
}

/// A file an earlier save left refused: its name, the words that say why, Try Again, or Discard when no
/// retry can change the answer. The share sheet leads with these, and so does the workspace's Files screen
/// in the app (Work/ShareRefused.swift).
struct ShareRefusedRow: View {
    let item: ShareItem
    /// The file is on its way again: a spinner stands where Try Again was.
    var trying = false
    let retry: () -> Void
    let discard: () -> Void
    /// The mark column's width: the share sheet's own, or the Files rows' slot where the Files screen shows it.
    var markWidth: CGFloat = Layout.glyphWidth

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            // A failed save leads with the desktop's failure mark; its reason is under the name, not the state again.
            Glyph(.exclamationmarkCircle)
                .foregroundStyle(Tint.destructive)
                .frame(width: markWidth)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name).textStep(.title).lineLimit(1)
                Text(item.words ?? "The host did not take it.").textStep(.meta, tint: Tint.destructiveText)
            }
            Spacer(minLength: 8)
            if trying {
                ProgressView()
            } else if item.canRetry {
                Button("Try Again", action: retry)
                    .tcButton(.secondary, size: .small)
            } else {
                // Quiet, never a red fill: the destructive words on the plain chip.
                Button(role: .destructive, action: discard) {
                    Text("Discard").foregroundStyle(Tint.destructiveText)
                }
                .tcButton(.secondary, size: .small)
            }
        }
        .frame(minHeight: Layout.rowHeight)
        .accessibilityIdentifier("share-earlier")
    }
}

/// One level of the folder picker: the folders inside a folder, read from the host as he goes. A tap on a
/// folder goes into it; Choose takes the folder shown. A level that could not be read says why, with Try Again.
private struct ShareFolderList: View {
    let model: ShareSheetModel
    let folder: ShareFolder
    @Binding var path: [ShareFolder]
    @State private var folders: [ShareFolder]?
    /// Why this level's last read failed; kept while Try Again reads, so the words stay put.
    @State private var failure: String?

    var body: some View {
        List {
            if let folders {
                if folders.isEmpty {
                    Text("No folders here").textStep(.meta).frame(minHeight: Layout.rowHeight).tcRow()
                }
                ForEach(folders, id: \.self) { child in
                    NavigationLink(value: child) { FolderLabel(name: child.name) }
                        .tcRow()
                }
            } else if let failure {
                ShareFailedRead(words: failure, retry: { await read() })
                    .tcRow()
            } else {
                // The level is on its way: one row with a spinner, where the folders will be.
                HStack(spacing: Layout.rowGap) {
                    ProgressView()
                    Text("Reading \(folder.name)").textStep(.meta)
                }
                .frame(minHeight: Layout.rowHeight)
                .tcRow()
            }
        }
        .tcList()
        .navigationTitle(folder.name)
        .tcTitle(folder.name)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Choose") {
                    model.choose(folder)
                    path = []
                }
                .fontWeight(.semibold)
                .accessibilityIdentifier("share-choose-folder")
            }
        }
        .task { await read() }
        .accessibilityIdentifier("share-folders")
    }

    private func read() async {
        folders = await model.folders(inside: folder)
        failure = folders == nil ? model.folderFailure : nil
    }
}

/// The app's failed-read row (`FailedRead`, Work/Shell/WorkPlaceScreen.swift), drawn here since the extension
/// compiles none of the app's screens: the words wrapping whole, Try Again beside them or under them at
/// accessibility sizes, a spinner in its place while it reads.
private struct ShareFailedRead: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let words: String
    let retry: () async -> Void
    @State private var reading = false

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Layout.rowGap))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Layout.rowGap))
        layout {
            Text(words)
                .textStep(.meta)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if reading {
                ProgressView()
            } else {
                // The sheet's own small action, as on a refused file's row.
                Button("Try Again") {
                    Task {
                        reading = true
                        await retry()
                        reading = false
                    }
                }
                .tcButton(.secondary, size: .small)
            }
        }
        .padding(.vertical, Layout.rowVertical)
        .frame(minHeight: Layout.rowHeight)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("share-folders-failed")
    }
}
