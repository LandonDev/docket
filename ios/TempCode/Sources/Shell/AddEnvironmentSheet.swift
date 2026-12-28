import AVFoundation
import SwiftUI
import TempCodeClient
import VisionKit

/// Sign this phone in to a computer from its sign-in link, or add one from a
/// key made on the desktop. A medium sheet with the system's 16 pt radius:
/// the method on top, the field, a refusal under the field in destructive
/// (never an alert), and a successful sign-in dismisses with the computer
/// already in the list.
struct AddEnvironmentSheet: View {
    /// Signing in again: the computer whose key is replaced; the sheet keeps its address, the computer its name.
    var replacing: PairedEnvironment? = nil

    private enum Method: String, CaseIterable, Identifiable {
        case link = "Sign-In Link"
        case key = "Key"
        var id: String { rawValue }
    }

    private enum Field: Hashable {
        case link
        case origin
        case key
    }

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focus: Field?
    @State private var method: Method = .link
    @State private var link = ""
    @State private var origin = ""
    @State private var key = ""
    @State private var error: String?
    @State private var busy = false
    @State private var scanning = false
    /// Tick once per outcome for the haptic.
    @State private var successes = 0
    @State private var refusals = 0

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TCSegmented("Method", selection: $method, options: Method.allCases.map { ($0, $0.rawValue) })
                        .accessibilityIdentifier("pair-method")
                        .padding(.vertical, 8)
                        .tcRow()
                }

                Section {
                    switch method {
                    case .link:
                        HStack(alignment: .top, spacing: Layout.rowGap) {
                            TextField("Sign-in link", text: $link)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                                .textContentType(.URL)
                                .submitLabel(.go)
                                .focused($focus, equals: .link)
                                .onSubmit { submit() }
                                .accessibilityIdentifier("pair-link")
                                .tcField(focused: focus == .link, invalid: linkInvalid)
                            if link.isEmpty {
                                PasteButton(payloadType: String.self) { strings in
                                    // Whichever thread hands the payload over, the state changes on the main actor.
                                    Task { @MainActor in
                                        guard let text = strings.first else { return }
                                        link = text
                                        // A pasted link that reads cleanly is redeemed at once.
                                        if PairingLink(text) != nil { submit() }
                                    }
                                }
                                // The system's own control (it draws the pasteboard's consent); its glyph and shape are its own.
                                .labelStyle(.iconOnly)
                                .controlSize(.small)
                                .frame(minHeight: Layout.rowHeight)
                                .transition(.opacity)
                            }
                        }
                        .animation(Motion.crossFade, value: link.isEmpty)
                        .padding(.vertical, 4)
                        .tcRow()
                        if link.isEmpty, DataScannerViewController.isSupported {
                            Button("Scan the Code", icon: .qrcode) { scanning = true }
                                .tcButton(.secondary, fill: true)
                                .accessibilityIdentifier("pair-scan")
                                .padding(.vertical, Layout.pageRowVertical)
                                .tcRow()
                        }
                    case .key:
                        TextField("Address", text: $origin)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .textContentType(.URL)
                            .submitLabel(.next)
                            .focused($focus, equals: .origin)
                            .onSubmit { focus = .key }
                            .accessibilityIdentifier("pair-origin")
                            .tcField(focused: focus == .origin, invalid: error != nil)
                            .padding(.vertical, 4)
                            .tcRow()
                        SecureField("Key", text: $key)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.go)
                            .focused($focus, equals: .key)
                            .onSubmit { submit() }
                            .accessibilityIdentifier("pair-key")
                            .tcField(focused: focus == .key, invalid: error != nil)
                            .padding(.vertical, 4)
                            .tcRow()
                    }
                    if let error {
                        InlineFieldError(message: error)
                            .padding(.vertical, 6)
                            .tcRow()
                            .rowAppearTransition()
                    }
                    // A refusal says what to do next: the hint is quiet until he types again.
                    if error == nil {
                        SectionNote(hint)
                            .contentTransition(.opacity)
                            .animation(Motion.crossFade, value: hint)
                    }
                }
            }
            .tcList()
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(replacing == nil ? "Add a Computer" : "Sign In Again")
            .tcTitle(replacing == nil ? "Add a Computer" : "Sign In Again")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    ZStack {
                        Button(replacing == nil ? "Add" : "Sign In") { submit() }
                            .disabled(!canAdd || busy)
                            .opacity(busy ? 0 : 1)
                            .accessibilityIdentifier("pair-submit")
                        ProgressView()
                            .opacity(busy ? 1 : 0)
                            .accessibilityHidden(!busy)
                    }
                    .animation(Motion.crossFade, value: busy)
                }
                .highVisibility()
            }
            .interactiveDismissDisabled(busy)
            .onChange(of: method) { _, _ in
                withAnimation(Motion.rowLeave) { error = nil }
                focus = method == .link ? .link : .origin
            }
            .onChange(of: link) { _, _ in clearErrorIfTyping() }
            .fullScreenCover(isPresented: $scanning) {
                CodeScanner { text in
                    guard let text else { scanning = false; return }
                    guard PairingLink(text) != nil else { return }
                    link = text
                    scanning = false
                    submit()
                }
            }
            .onChange(of: key) { _, _ in clearErrorIfTyping() }
            .onChange(of: origin) { _, _ in clearErrorIfTyping() }
        }
        .tcSheet(.form)
        .sensoryFeedback(.success, trigger: successes)
        .sensoryFeedback(.error, trigger: refusals)
        .task {
            if let replacing {
                origin = replacing.origin.absoluteString
            }
            #if DEBUG
            // The proof's refused pairing: the test server's origin with a code it never made.
            if TestHooks.sheet == "pair-error",
               let real = ProcessInfo.processInfo.environment["TC_TEST_PAIR_LINK"],
               let parsed = PairingLink(real) {
                link = "\(parsed.origin.absoluteString)/pair#AAAAA-BBBBB"
                submit()
                return
            }
            #endif
            // The first field takes the keyboard once the sheet has settled.
            try? await Task.sleep(for: .milliseconds(350))
            if focus == nil { focus = method == .link ? .link : .origin }
        }
    }

    /// The link field's edge reads destructive while a refusal stands, or while its words are not a sign-in link (the
    /// hint under it says so).
    private var linkInvalid: Bool {
        error != nil || (!link.isEmpty && PairingLink(link) == nil)
    }

    private var canAdd: Bool {
        switch method {
        case .link: PairingLink(link) != nil
        case .key: URL(string: origin.trimmingCharacters(in: .whitespaces))?.host != nil && key.trimmingCharacters(in: .whitespaces).hasPrefix("tc_")
        }
    }

    /// Under the field: what the sheet recognised, or how to get a link.
    private var hint: String {
        switch method {
        case .link:
            if let parsed = PairingLink(link) {
                return "Signs in to \(parsed.origin.host ?? parsed.origin.absoluteString)."
            }
            return link.isEmpty
                ? SignInWords.linkHint
                : "That is not a sign-in link. Copy the whole link from the computer."
        case .key:
            return SignInWords.keyHint
        }
    }

    private func clearErrorIfTyping() {
        guard error != nil else { return }
        withAnimation(Motion.rowLeave) { error = nil }
    }

    private func submit() {
        guard canAdd, !busy else { return }
        Task { await add() }
    }

    private func add() async {
        busy = true
        withAnimation(Motion.rowLeave) { error = nil }
        defer { busy = false }
        let byLink = method == .link
        do {
            switch method {
            case .link:
                // The key is named for this phone on the computer; the computer keeps its own name here.
                _ = try await model.registry.add(pairingLink: link, clientName: UIDevice.current.model)
            case .key:
                guard let url = URL(string: origin.trimmingCharacters(in: .whitespaces)) else { return }
                _ = try await model.registry.add(origin: url, key: key)
            }
            successes += 1
            dismiss()
        } catch {
            refusals += 1
            // The host's "invalid or expired pairing code" in the glossary's words, with the way forward.
            withAnimation(Motion.rowAppear) { self.error = SignInWords.refusal(error, link: byLink) }
        }
    }
}

/// The camera on the sign-in link's QR code, as the desktop draws it beside the link. Every code read is handed over;
/// `nil` is Cancel, or no camera.
private struct CodeScanner: UIViewControllerRepresentable {
    let read: (String?) -> Void

    func makeUIViewController(context: Context) -> UINavigationController {
        let camera = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        camera.delegate = context.coordinator
        camera.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { _ in read(nil) })
        camera.navigationItem.title = "Scan the Code"
        return UINavigationController(rootViewController: camera)
    }

    func updateUIViewController(_ controller: UINavigationController, context: Context) {
        guard let camera = controller.viewControllers.first as? DataScannerViewController, !camera.isScanning, !context.coordinator.started else { return }
        context.coordinator.started = true
        Task {
            // The first start asks for the camera; refused, the sheet is back with its field.
            guard await AVCaptureDevice.requestAccess(for: .video), (try? camera.startScanning()) != nil else { return read(nil) }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(read: read) }

    @MainActor final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let read: (String?) -> Void
        var started = false

        init(read: @escaping (String?) -> Void) { self.read = read }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let code) in addedItems {
                if let text = code.payloadStringValue { read(text) }
            }
        }

        func dataScanner(_ dataScanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) { read(nil) }
    }
}
