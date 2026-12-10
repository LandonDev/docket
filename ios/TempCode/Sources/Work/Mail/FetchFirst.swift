import SwiftUI
import TempCodeClient
import TempCodeContract

/// A mail's file, or a chat's, comes onto its host before its kind can read it (docs/agents/work-mail.md
/// "Attachments"): `work.canvas.fetch` streams it from LifeOS's store into the item's own folder there, and the
/// `work.canvas.fetch` push says how much has come. Until then the reader's own loading shape stands in, with
/// the share once the store says the size; a refusal is the host's words with Try Again.
struct FetchFirst<Content: View>: View {
    let client: EnvironmentClient
    let item: CanvasItem
    @ViewBuilder let content: () -> Content

    private enum Phase: Equatable { case fetching, ready(String), failed(String) }
    @State private var phase: Phase = .fetching

    var body: some View {
        Group {
            switch phase {
            case .fetching:
                ReaderLoading(progress: client.work.canvas.fetching[item.id] ?? nil, words: "Coming from LifeOS")
            case .ready:
                content()
            case .failed(let words):
                EmptyState(ReaderVerbs.title(of: item), icon: .exclamationmarkTriangle, detail: words) {
                    Button("Try Again") { Task { await fetch() } }
                        .tcButton(.secondary, size: .small)
                }
            }
        }
        .task(id: item.id) { await fetch() }
    }

    private func fetch() async {
        // A return to a file already fetched keeps the reader as it was: no loading flash, no scroll reset.
        guard phase != .ready(item.id) else { return }
        // A key that may not read his mail's files is told so, not refused by the host.
        guard client.work.may(.canvasFetch) else { return phase = .failed("\(ThisDevice.Opening.thisDevice)’s key can’t read mail files.") }
        phase = .fetching
        do {
            try await client.work.canvas.fetch(item)
            phase = .ready(item.id)
        } catch is CancellationError {
            // Leaving the page mid-fetch is no failure; the next appearance fetches again.
        } catch {
            if Task.isCancelled { return }
            phase = .failed(ActionError.wrap(error).message)
        }
    }
}
