import PhotosUI
import SwiftUI
import TempCodeClient
import TempCodeContract
import UniformTypeIdentifiers

/// New in the folder shown (docs/IOS-DESIGN.md "Files"): a Document, a Sheet or a Folder under the name he
/// types (the kind's "Untitled …" when he types none), one made from the job's templates with its fields filled
/// (M5b, `work.templates.make` into this folder), and Upload from Photos or Files into the same folder.
/// Each part shows only where the place does it; what the host refuses shows its sentence under the field.
struct FilesNewSheet: View {
    @Environment(\.dismiss) private var dismiss
    let client: EnvironmentClient
    let workspaceId: String
    let place: FilePlace
    let at: FolderRef
    private typealias Kind = Methods.WorkFilesMake.Params.Kind
    @State private var kind: Kind = .document
    @State private var name = ""
    @State private var making = false
    @State private var error: String?
    @State private var photo: PhotosPickerItem?
    @State private var importing = false
    /// The job's shelf, read once the sheet opens (nil: reading or not offered).
    @State private var templates: [TemplatePhone]?
    /// The name field's focus, for its edge.
    @FocusState private var nameFocused: Bool

    private var files: FilesHost { client.work.files }
    private var canMake: Bool { FilesRules.offers(place, .make, caps: files.caps) }
    private var canUpload: Bool { FilesRules.offers(place, .upload, caps: files.caps) }

    static func offers(_ place: FilePlace, caps: FilesRules.Caps) -> Bool {
        FilesRules.offers(place, .make, caps: caps) || FilesRules.offers(place, .upload, caps: caps)
    }

    var body: some View {
        NavigationStack {
            List {
                if canMake {
                    Section {
                        TCSegmented("Kind", selection: $kind, options: [(Kind.document, "Document"), (Kind.sheet, "Sheet"), (Kind.folder, "Folder")])
                            .accessibilityIdentifier("files-new-kind")
                            .padding(.top, Layout.headingBelow)
                            .tcRow()
                        TextField(FilesRules.untitled(kind), text: $name)
                            .submitLabel(.done)
                            .onSubmit { Task { await make() } }
                            .focused($nameFocused)
                            .tcField(focused: nameFocused)
                            .accessibilityIdentifier("files-new-name")
                            .padding(.vertical, Layout.rowVertical)
                            .tcRow()
                        if let error {
                            Text(error).textStep(.meta, tint: Tint.destructiveText).tcRow()
                        }
                    }
                }
                if canMake, let templates, !templates.isEmpty {
                    Section {
                        ForEach(templates, id: \.id) { template in
                            NavigationLink {
                                TemplateFillView(work: client.work, workspaceId: workspaceId, at: at, template: template) { made in
                                    FleetToastCenter.shared.post(note: TemplateFill.madeWords(made))
                                    dismiss()
                                }
                            } label: {
                                Label(template.name, icon: Icon(named: TemplateFill.glyph(template.kind)))
                                    .labelStyle(.tcGlyph())
                            }
                            .tcRow()
                            .accessibilityIdentifier("files-new-template")
                        }
                    } header: {
                        SectionHeader("From a Template")
                    }
                }
                if canUpload {
                    Section {
                        PhotosPicker(selection: $photo, matching: .any(of: [.images, .videos])) {
                            Label("From Photos", icon: .photoOnRectangle)
                                .labelStyle(.tcGlyph())
                        }
                        .tcRow()
                        .accessibilityIdentifier("files-upload-photos")
                        Button { importing = true } label: {
                            Label("From Files", icon: .folder)
                                .labelStyle(.tcGlyph())
                        }
                        .tcRow()
                        .accessibilityIdentifier("files-upload-files")
                    } header: {
                        SectionHeader("Upload")
                    }
                }
            }
            .tcList()
            .navigationTitle("New")
            .tcTitle("New")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                if canMake {
                    ToolbarItem(placement: .confirmationAction) {
                        if making {
                            ProgressView()
                        } else {
                            Button("Create") { Task { await make() } }
                                .accessibilityIdentifier("files-new-create")
                        }
                    }
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.item]) { result in
                guard case .success(let url) = result else { return }
                guard let copy = try? FilesNewSheet.copy(url) else { return error = "That file did not open." }
                upload(named: copy.lastPathComponent, removing: copy) { try .file(copy) }
            }
            .onChange(of: photo) {
                guard let photo else { return }
                let name = FilesNewSheet.photoName(photo.supportedContentTypes.first)
                upload(named: name) {
                    guard let data = try? await photo.loadTransferable(type: Data.self) else { throw ActionError.refused(message: "The photo did not load.", forbidden: false) }
                    return .data(data, name: name)
                }
            }
        }
        .tcSheet(.form)
        .task {
            guard canMake, client.work.may(.templatesList), client.work.may(.templatesMake) else { return }
            templates = try? await client.work.templates(workspaceId)
        }
    }

    private func make() async {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !typed.isEmpty, let problem = FilesRules.nameProblem(typed) { return error = problem }
        making = true
        defer { making = false }
        do {
            try await files.make(workspaceId, in: at, kind: kind, name: typed.isEmpty ? nil : typed)
            dismiss()
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }

    /// The sheet goes at once; the upload's row, there from the pick, shows its progress, or why it failed,
    /// a source that did not load included. `removing`: the app's own copy of a picked file, which goes once the
    /// upload ends either way.
    private func upload(named name: String, removing copy: URL? = nil, _ source: @escaping @MainActor () async throws -> UploadSource) {
        let files = files
        let workspaceId = workspaceId
        let at = at
        Task {
            defer { if let copy { OriginalFiles.remove(copy) } }
            // A failure stays on the row with its reason until Dismiss.
            try? await files.upload(workspaceId, into: at, named: name, source)
        }
        dismiss()
    }

    /// A file picked in Files, copied while the app may open it, so the upload's later reads need no grant.
    private static func copy(_ url: URL) throws -> URL {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let copy = try OriginalFiles.place(for: url.lastPathComponent)
        try FileManager.default.copyItem(at: url, to: copy)
        return copy
    }

    /// Photos gives no name: the camera's own form, with the picked type's extension.
    private static func photoName(_ type: UTType?, now: Date = .now) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyyMMdd_HHmmss"
        return "IMG_\(format.string(from: now)).\(type?.preferredFilenameExtension ?? "jpg")"
    }
}

/// A template's fields, filled before it is made into the folder (`work.templates.make`): one field a name the
/// template asks for, each left empty stays in the file as written; Date, Name and Job fill themselves.
private struct TemplateFillView: View {
    let work: WorkHost
    let workspaceId: String
    let at: FolderRef
    let template: TemplatePhone
    let made: (Methods.WorkTemplatesMake.Output) -> Void
    @State private var values: [String: String] = [:]
    @State private var making = false
    @State private var error: String?
    @FocusState private var focus: String?

    var body: some View {
        List {
            if !template.fields.isEmpty {
                Section {
                    ForEach(Array(template.fields.enumerated()), id: \.element) { index, field in
                        TextField(field, text: Binding(get: { values[field] ?? "" }, set: { values[field] = $0 }))
                            .focused($focus, equals: field)
                            .submitLabel(index == template.fields.count - 1 ? .done : .next)
                            .onSubmit {
                                if index + 1 < template.fields.count { focus = template.fields[index + 1] } else { Task { await make() } }
                            }
                            .tcField(focused: focus == field)
                            .accessibilityIdentifier("template-field")
                            .padding(.vertical, Layout.rowVertical)
                            .tcRow()
                    }
                    if let error {
                        Text(error).textStep(.meta, tint: Tint.destructiveText).tcRow()
                    }
                }
            } else if let error {
                Text(error).textStep(.meta, tint: Tint.destructiveText).tcRow()
            }
        }
        .tcList()
        .navigationTitle(template.name)
        .tcTitle(template.name)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                if making {
                    ProgressView()
                } else {
                    Button("Make") { Task { await make() } }
                        .accessibilityIdentifier("template-make")
                }
            }
        }
        .onAppear { focus = template.fields.first }
    }

    private func make() async {
        guard !making else { return }
        making = true
        defer { making = false }
        do {
            made(try await work.makeFromTemplate(workspaceId, template: template, into: at, values: values))
        } catch {
            self.error = ActionError.wrap(error).message
        }
    }
}
