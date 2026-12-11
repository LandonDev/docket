import CoreGraphics
import SwiftUI
import TempCodeClient
import UIKit

/// A receipt, from Home's `doc.viewfinder` (docs/IOS-DESIGN.md "The
/// receipt"): the scan's picture beside Amount, then Date and Seller, then
/// Category and Job, and Save. The fields fill when a host's parser answers;
/// he can type over any of them first. Cancel and a failed Save keep the
/// draft on the phone; only a host's answer removes it.
struct ReceiptSheet: View {
    /// The field being typed in: its edge takes the accent (`tcField(focused:)`).
    @FocusState private var focus: String?
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Bindable var receipt: Receipt
    @State private var saved = 0
    @State private var scanning = false
    @State private var discarding = false

    /// Only a host whose key may file one (`work.money.receive`, operate).
    private var hosts: [any MoneyHost] { model.registry.ordered.filter { $0.work.isOn && $0.work.may(.moneyReceive) }.map { $0.work } }

    private var title: String {
        guard receipt.pending > 1, let position = receipt.position else { return "Receipt" }
        return "Receipt \(position) of \(receipt.pending)"
    }

    var body: some View {
        NavigationStack {
            List {
                // Recovery comes first: while a scan is held, nothing else shows, so nothing can take its place.
                if receipt.unkept != nil {
                    Section {
                        Button("Try Again", icon: .arrowClockwise) { Task { _ = await receipt.keepAgain() } }
                            .tcRow(.ruled)
                            .accessibilityIdentifier("receipt-keep-again")
                        Button(role: .destructive) { receipt.dropUnkept() } label: {
                            Label("Discard Scan", icon: .trash).foregroundStyle(Tint.destructiveText)
                        }
                        .tcRow(.ruled)
                    } footer: {
                        // On the column's ground, never the system's footer band (`tcFooter`).
                        Group {
                            Text(notKept).textStep(.meta, tint: Tint.destructiveText)
                        }
                        .tcFooter()
                    }
                } else if let draft = receipt.current {
                    Section {
                        HStack(spacing: Layout.rowGap) {
                            ReceiptPicture(draft: draft, receipt: receipt)
                            // The desktop's quiet "$" before every amount.
                            HStack(spacing: 0) {
                                Text("$").foregroundStyle(.secondary).accessibilityHidden(true)
                                TextField("Amount", text: $receipt.amount, prompt: Text("0.00"))
                                    .keyboardType(.decimalPad)
                                    .foregroundStyle(receipt.amountValid ? Ink.foreground : Tint.destructiveText)
                                    .focused($focus, equals: "amount")
                                    .accessibilityIdentifier("receipt-amount")
                            }
                            .tcField(focused: focus == "amount")
                        }
                        .padding(.vertical, Layout.rowVertical)
                        .tcRow()
                        date
                        TextField("Seller", text: $receipt.seller)
                            .textInputAutocapitalization(.words)
                            .focused($focus, equals: "seller")
                            .workFieldRow(focused: focus == "seller")
                            .accessibilityIdentifier("receipt-seller")
                    }
                    Section {
                        Picker("Category", selection: $receipt.category) {
                            Text("None").tag(String?.none)
                            ForEach(receipt.categories, id: \.self) { Text($0).tag(String?.some($0)) }
                        }
                        .tcRow(.ruled)
                        .accessibilityIdentifier("receipt-category")
                        job
                            .tcRow(.ruled)
                    } footer: {
                        // On the column's ground, never the system's footer band (`tcFooter`).
                        Group {
                            if let problem = receipt.problem { Text(problem).textStep(.meta, tint: Tint.destructiveText) }
                        }
                        .tcFooter()
                    }
                    Section {
                        Button("Scan Another", icon: .docViewfinder) { ReceiptFlow.scan(camera: $scanning, take: add) }
                            .tcRow(.ruled)
                        // One colour: the glyph takes the destructive tint with its words.
                        Button(role: .destructive) { discarding = true } label: {
                            Label("Discard Receipt", icon: .trash).foregroundStyle(Tint.destructiveText)
                        }
                        .tcRow(.ruled)
                    }
                }
            }
            .tcList()
            .disabled(receipt.saving)
            // "Filed in …" when another receipt keeps the sheet up; Home shows it once the sheet closes.
            .fleetToastInset()
            .navigationTitle(title)
            .tcTitle(title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if receipt.saving {
                        ProgressView()
                    } else {
                        Button("Save") { Task { await save() } }
                            .disabled(!receipt.canSave)
                            .accessibilityIdentifier("receipt-save")
                    }
                }
            }
            .confirmationDialog("Discard this receipt?", isPresented: $discarding, titleVisibility: .visible) {
                Button("Discard Receipt", role: .destructive) {
                    receipt.discard()
                    if receipt.pending == 0 { dismiss() }
                }
            }
            .task(id: receipt.current?.key) {
                await receipt.find(hosts)
                await receipt.read(hosts)
                #if DEBUG
                await ReceiptFixture.saveForProof(receipt, hosts: hosts) { landed() }
                #endif
            }
        }
        .tcSheet(.editor)
        .interactiveDismissDisabled(receipt.saving)
        .sensoryFeedback(.impact(weight: .light), trigger: saved)
        .receiptCamera(isPresented: $scanning, take: add)
    }

    /// The date as read or picked, never after today; none until either.
    @ViewBuilder
    private var date: some View {
        if let day = receipt.date.flatMap(ReceiptDay.date) {
            DatePicker("Date", selection: Binding(get: { day }, set: { receipt.date = ReceiptDay.string($0) }), in: ReceiptDay.first...Date.now, displayedComponents: .date)
                .tcRow(.ruled)
                .accessibilityIdentifier("receipt-date")
        } else {
            Button("Add Date") { receipt.date = ReceiptDay.string(.now) }
                .tcButton(.secondary, size: .small, fill: true)
                .tcRow()
                .accessibilityIdentifier("receipt-date")
        }
    }

    /// The jobs the hosts keep, the last sector used first, and the one the draft holds; a spinner while the hosts are asked.
    @ViewBuilder
    private var job: some View {
        let choices = receipt.choices
        if choices.isEmpty {
            PageRow("Job") {
                if receipt.finding { ProgressView() }
            }
        } else {
            Picker("Job", selection: Binding(get: { receipt.chosen?.id ?? "" }, set: { id in
                guard let job = choices.first(where: { $0.id == id }) else { return }
                receipt.pick(job)
                // The parser again, for this job: the category he did not choose follows it.
                Task { await receipt.read(hosts) }
            })) {
                ForEach(choices) { job in
                    Label { Text(name(of: job, among: choices)) } icon: { SectorDot(sector: job.sector) }
                        .tag(job.id)
                }
            }
            // Once a part has gone to a host the receipt is that host's job's.
            .disabled(receipt.pinned)
            .accessibilityIdentifier("receipt-job")
        }
    }

    /// The job's name; with the host's own name after it when two hosts keep a job of that name.
    private func name(of job: ReceiptJob, among choices: [ReceiptJob]) -> String {
        guard choices.contains(where: { $0.name == job.name && $0.id != job.id }),
              let host = model.registry.ordered.first(where: { $0.environment.id == job.hostId }) else { return job.name }
        return "\(job.name) (\(host.environment.name))"
    }

    private func add(_ scan: ReceiptScan) {
        Task { _ = try? await receipt.add(file: scan.file, mime: scan.mime, pages: scan.pages) }
    }

    private func save() async {
        guard await receipt.save(hosts) != nil else { return }
        landed()
    }

    /// Why the scan is held in memory, with the system's words.
    private var notKept: String {
        guard let reason = receipt.unkeptReason else { return Receipt.notKept }
        return "\(Receipt.notKept) \(reason)"
    }

    /// The host has it: the light impact, where it went, and the sheet closes unless another waits.
    private func landed() {
        saved += 1
        if let line = receipt.outcome { FleetToastCenter.shared.post(note: line) }
        // Another waits: the sheet goes on to it.
        if receipt.pending == 0 { dismiss() }
    }
}

/// The scan as the photos strip draws a photo: 56 pt at the row radius with a
/// hairline in the border's ink, the muted step round a page that does not fill the box. A PDF shows its first page.
private struct ReceiptPicture: View {
    let draft: ReceiptDraft
    let receipt: Receipt
    @State private var image: UIImage?
    private var size: CGFloat { ComposerUpload.thumbnailPoints }
    private var outline: Color { Edge.border }

    var body: some View {
        // The whole page fitted inside the box, the fill behind it: a square crop would cut the seller's name off.
        ZStack {
            Surface.muted
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle.rowCorner)
        .hairlineBorder(RoundedRectangle.rowCorner, color: outline)
        .accessibilityLabel("Scan")
        .task(id: draft.key) { image = await thumbnail() }
    }

    /// The file is read, and a PDF's first page drawn, off the main actor.
    private func thumbnail() async -> UIImage? {
        let side = size * 3
        let page = receipt.pictures(draft).first
        let data = page == nil ? await receipt.scan(draft) : nil
        let pdf = page == nil && draft.mime != "image/jpeg"
        return await Task.detached(priority: .userInitiated) {
            if pdf { return data.flatMap { ReceiptThumbnail.firstPage($0, side: side) } }
            guard let picture = page ?? data else { return nil }
            return await UIImage(data: picture)?.byPreparingThumbnail(ofSize: CGSize(width: side, height: side))
        }.value
    }
}

/// A PDF scan's first page drawn white-backed at `side` points on its long edge.
private nonisolated enum ReceiptThumbnail {
    static func firstPage(_ data: Data, side: CGFloat) -> UIImage? {
        guard let provider = CGDataProvider(data: data as CFData),
              let first = CGPDFDocument(provider)?.page(at: 1) else { return nil }
        let box = first.getBoxRect(.mediaBox)
        let scale = side / max(box.width, box.height, 1)
        let target = CGSize(width: box.width * scale, height: box.height * scale)
        return UIGraphicsImageRenderer(size: target).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: target))
            context.cgContext.translateBy(x: 0, y: target.height)
            context.cgContext.scaleBy(x: scale, y: -scale)
            context.cgContext.drawPDFPage(first)
        }
    }
}

/// The wire's day (YYYY-MM-DD) in the phone's own calendar.
enum ReceiptDay {
    private static let format: DateFormatter = {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()

    /// The first day the ledger reads (the host refuses a date before 1990).
    static let first: Date = format.date(from: "1990-01-01")!

    static func date(_ day: String) -> Date? { format.date(from: day) }
    static func string(_ date: Date) -> String { format.string(from: date) }
}

/// The sheet shows one receipt queue, by its identity.
extension Receipt: @retroactive Identifiable {}
