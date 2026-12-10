import AVKit
import Combine
import ImageIO
import SwiftUI
import TempCodeClient
import TempCodeContract

/// Images and video (milestone 47): the newest version. A video plays the
/// host's HLS proxy (its segments fetched and joined into one file here), or,
/// for a key that may read files, the proxy or the original by its media
/// token; its comments are listed by time, and Comment pins his words to the
/// frame the player shows. A picture is drawn from its Deep Zoom tiles, or
/// read whole by its token.
struct MediaItemView: View {
    let client: EnvironmentClient
    let item: CanvasItem
    /// On the reader page a tap on a picture hides the bars (Work/Reader/FileReaderPage.swift).
    @Environment(\.readerTap) private var tap
    /// A check on a version still being prepared failed: its reason stands in the spinner's place until a read lands.
    @State private var refresh = RefreshFailure()

    var body: some View {
        let canRead = client.environment.caps.contains(.admin)
        ItemLoad(host: client.environment.name, read: { try await client.work.canvas.media(item.id, canRead: canRead) }, onRead: { _ in refresh.answered() },
                 onRefreshFailed: { refresh.failed($0) }) { view, reload in
            if let version = view.versions.max(by: { $0.n < $1.n }) {
                switch version.state {
                case .failed:
                    EmptyState(version.name, icon: .exclamationmarkTriangle, detail: version.error ?? "The host could not read this file.")
                case .ready, .probing, .preparing, .unknown:
                    switch MediaPick.of(version.plays, ready: version.state == .ready, canRead: canRead) {
                    case .segments(let initSegment, let count, let table):
                        VideoVersionView(client: client, item: item, view: view, versionId: version.id, source: .segments(init: initSegment, count: count), table: table)
                            .id(version.id)
                    case .file(let token, let table):
                        VideoVersionView(client: client, item: item, view: view, versionId: version.id, source: .token(token), table: table)
                            .id(version.id)
                    case .image(let token):
                        TokenPicture(client: client, token: token)
                            .contentShape(Rectangle())
                            .onTapGesture { tap?() }
                    case .picture(_, let width, let height, let tile, let overlap, let levels, let minLevel):
                        PictureView(client: client, itemId: item.id, versionId: version.id, grid: TileGrid(width: width, height: height, tile: tile, levels: levels, minLevel: minLevel, maxSide: 2048), tile: Int(tile), overlap: Int(overlap))
                            .contentShape(Rectangle())
                            .onTapGesture { tap?() }
                    case .preparing:
                        if let words = refresh.error {
                            // The checks stop here; Try Again reads the item again, and a version still being
                            // prepared takes up the checks.
                            refresh.row(words, reload: reload, identifier: "media-preparing-failed")
                                .padding(.horizontal, Layout.textEdge)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        } else {
                            Preparing(reload: reload)
                        }
                    case .none:
                        EmptyState(version.name, icon: .desktopcomputer, detail: "This file opens on the computer.")
                    }
                }
            } else {
                EmptyState("Nothing to Show", icon: .photo)
            }
        }
        .accessibilityIdentifier("media-item")
    }
}

/// The host is still cutting the proxy or the tiles: read again in a moment.
private struct Preparing: View {
    let reload: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            ProgressView()
            Text("Preparing for \(ThisDevice.thePhone)").textStep(.meta)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Every two seconds until the host's answer replaces this view: a task runs once per appearance,
        // and a single reload left a proxy still being cut on this screen for good.
        .task {
            TickLedger.begin("media.preparing"); defer { TickLedger.end("media.preparing") }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                reload()
            }
        }
    }
}

private struct VideoVersionView: View {
    /// The HLS proxy's segments, or a file read by its media token.
    enum Source {
        case segments(init: String, count: Int)
        case token(String)
    }

    let client: EnvironmentClient
    let item: CanvasItem
    let view: MediaPhoneView
    let versionId: String
    let source: Source
    let table: FrameTable
    @State private var player: AVPlayer?
    @State private var loaded = 0
    @State private var failure: String?
    /// The file came down but would not play: Try Again fetches it afresh.
    @State private var unplayable = false
    @State private var round = 0
    @State private var comment = ""
    @State private var posting = false
    @State private var notes: [MediaPhoneNote] = []
    /// The notes he posted here, kept while a read of the item has yet to carry them.
    @State private var posted: Set<String> = []
    @State private var postError: String?
    @FocusState private var focused: Bool

    var body: some View {
        // On the open Duo the video stands on the leading page and its comments on the trailing; on a table the video
        // stands above the band and its comments and field lie below (`ReaderSpread`).
        ReaderSpread(companion: .frameNotes) {
            picture
        } with: {
            comments.companionAway()
        } single: { picture, comments in
            VStack(spacing: 0) {
                picture
                comments
            }
        }
        // Each read of the item brings its notes; one he posted here stays until a read carries it.
        .onChange(of: view.notes, initial: true) { _, all in
            let heard = all.filter { $0.anchor.versionId == versionId && $0.kind == .comment }
            let ids = Set(heard.map(\.id))
            let next = heard + notes.filter { !ids.contains($0.id) && posted.contains($0.id) }
            if notes != next { notes = next }
        }
        .task(id: round) { await load() }
        // The copy the player read from lasts as long as this view: nothing of the file stays on the phone.
        .onDisappear {
            player?.pause()
            player = nil
            MediaFiles.remove(MediaFiles.file(item: item.id, version: versionId))
        }
    }

    private var picture: some View {
            Group {
                if let failure {
                    // A download or a player that fails says why, with Try Again; the notes and the comment field stay.
                    EmptyState("Can’t Play This", icon: .exclamationmarkTriangle, detail: failure) {
                        Button("Try Again", action: retry).tcButton(.secondary, size: .small)
                    }
                    .accessibilityIdentifier("media-failed")
                } else if let player {
                    VideoPlayer(player: player)
                        .onReceive(player.currentItem?.publisher(for: \.status).eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { status in
                            guard status == .failed else { return }
                            failure = player.currentItem?.error.map { ActionError.wrap($0).message } ?? "The video did not play."
                            unplayable = true
                            self.player = nil
                        }
                } else {
                    VStack(spacing: 8) {
                        if case .segments(_, let count) = source {
                            ProgressView(value: Double(loaded), total: Double(count + 1))
                                .frame(maxWidth: 200)
                        } else {
                            ProgressView()
                        }
                        Text("Loading video").textStep(.meta)
                    }
                }
            }
            .aspectRatio(16 / 9, contentMode: .fit)
            .frame(maxWidth: .infinity)
            // The desktop's media ground (`--media-ground`, the stage): the frame's own colours on it.
            .background(Surface.sidebar)
    }

    private var comments: some View {
        VStack(spacing: 0) {
            List {
                ForEach(notes.sorted { ($0.anchor.frame ?? 0) < ($1.anchor.frame ?? 0) }, id: \.id) { note in
                    Button {
                        if let frame = note.anchor.frame { player?.seek(to: CMTime(seconds: table.frameCentre(frame), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(mediaClock(table.frameStart(note.anchor.frame ?? 0)))
                                .textStep(.stamp)
                                .monospacedDigit()
                                .frame(width: 44, alignment: .leading)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(MediaNoteBy.name(note.by)).textStep(.meta, weight: .medium)
                                // A suggested note reads in muted until it is his.
                                Text(note.body).textStep(.title, tint: note.state == .suggested ? Ink.muted : nil)
                            }
                        }
                        .padding(.vertical, Layout.rowVertical)
                    }
                    .buttonStyle(.pressable)
                    .tcRow()
                }
            }
            .tcList()
            .overlay {
                if notes.isEmpty { Text("No comments").textStep(.meta) }
            }
            if client.work.may(.mediaNote) {
                if DeskDevice.pad {
                    // In an iPad's companion column the field sits on the column's ground (`CompanionComposer`).
                    InCompanionReader { inColumn in
                        if inColumn { columnFoot } else { pageFoot }
                    }
                } else {
                    pageFoot
                }
            }
        }
    }

    /// The comment field under the notes, as the phone has it.
    @ViewBuilder
    private var pageFoot: some View {
        // The frame's note above the thread's own glass composer: the kit's field with the solid send inside it.
        CommentDock(
            prompt: "Comment at this frame",
            text: $comment,
            focused: $focused,
            look: .field,
            sends: !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !posting && player != nil,
            busy: posting,
            sendLabel: "Post",
            fieldIdentifier: "media-comment",
            sendIdentifier: "media-post"
        ) { Task { await post() } }
        .padding(.horizontal, Layout.textEdge)
        .padding(.vertical, Layout.rowVertical)
        if let postError {
            Text(postError).textStep(.meta, tint: Tint.destructiveText)
                .padding(.horizontal, Layout.textEdge)
                .padding(.bottom, 8)
        }
    }

    /// The comment field in an iPad's companion column: the kit's field and send on the column's one ground.
    @ViewBuilder
    private var columnFoot: some View {
        CompanionComposer(placeholder: "Comment at this frame", text: $comment, focused: $focused, busy: posting || player == nil, sendLabel: "Post", identifier: "media-post") {
            Task { await post() }
        }
        if let postError {
            Text(postError).textStep(.meta, tint: Tint.destructiveText)
                .padding(.horizontal, Layout.textEdge)
                .padding(.bottom, Layout.rowVertical)
        }
    }

    /// Try Again: the same read again; a file that came down but would not play is fetched afresh.
    private func retry() {
        if unplayable { try? FileManager.default.removeItem(at: MediaFiles.file(item: item.id, version: versionId)) }
        unplayable = false
        failure = nil
        player = nil
        loaded = 0
        round += 1
    }

    /// The init segment and every media segment, joined: one fragmented MP4 the player reads from disk.
    private func load() async {
        let file = MediaFiles.file(item: item.id, version: versionId)
        if !FileManager.default.fileExists(atPath: file.path()) {
            do {
                switch source {
                case .segments(_, let count):
                    // Each segment goes to disk as it lands: a long recording never sits whole in memory.
                    try await client.work.canvas.mediaSegments(item.id, versionId: versionId, count: count, to: file) { loaded = $0 }
                case .token(let token):
                    try await client.work.canvas.mediaFile(token: token, to: file)
                }
            } catch {
                failure = ActionError.wrap(error).message
                return
            }
        }
        player = AVPlayer(url: file)
        #if DEBUG
        // The work set: `TC_TEST_ACTION=media-comment:<words>` posts them at the frame three seconds in.
        if let action = TestHooks.action, action.hasPrefix("media-comment:"), TestHooks.once("media-comment"), let player {
            await player.seek(to: CMTime(seconds: 3, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
            comment = String(action.dropFirst("media-comment:".count))
            await post()
        }
        #endif
    }

    private func post() async {
        guard let player else { return }
        posting = true
        defer { posting = false }
        let frame = table.frameAt(player.currentTime().seconds)
        do {
            postError = nil
            let note = try await client.work.canvas.comment(item.id, versionId: versionId, frame: frame, body: comment.trimmingCharacters(in: .whitespacesAndNewlines))
            posted.insert(note.id)
            notes.append(note)
            comment = ""
            focused = false
        } catch {
            postError = ActionError.wrap(error).message
        }
    }
}

/// A picture from its Deep Zoom tiles at a level no wider than the screen needs, pinch to zoom. Off the desk it is
/// drawn and pinched exactly as it always was: the screen's width times the zoom, each pinch from 1. In the desk the
/// zoom reads the picture's own viewport (`PictureZoom`), so beside the list or a companion it fills the room it has;
/// a pinch there goes on from the last, keeps the point under the fingers where it was, and never scrolls past the
/// picture.
private struct PictureView: View {
    let client: EnvironmentClient
    let itemId: String
    let versionId: String
    let grid: TileGrid
    let tile: Int
    let overlap: Int
    @Environment(\.shellFrame) private var frame
    @State private var image: UIImage?
    @State private var failure: String?
    @State private var zoom: CGFloat = 1

    var body: some View {
        Group {
            if let image, !(DeskDevice.pad && frame.isDesk) {
                ScrollView([.horizontal, .vertical]) {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .frame(width: UIScreen.main.bounds.width * zoom)
                }
                .gesture(MagnifyGesture().onChanged { zoom = min(4, max(1, $0.magnification)) })
            } else if let image {
                DeskPicture(image: image)
            } else if let failure {
                EmptyState("Can’t Show This", icon: .exclamationmarkTriangle, detail: failure)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task {
            guard image == nil else { return }
            await load()
        }
    }

    /// The tiles, four asked at a time, then drawn into one picture off the main actor.
    private func load() async {
        let canvas = client.work.canvas
        let (itemId, versionId, level) = (itemId, versionId, grid.level)
        let cells = (0..<grid.rows).flatMap { y in (0..<grid.columns).map { x in (x, y) } }
        var tiles: [(x: Int, y: Int, data: Data)] = []
        do {
            try await withThrowingTaskGroup(of: (Int, Int, Data).self) { group in
                var next = 0
                while next < cells.count || !group.isEmpty {
                    // Four in flight: a fifth waits for one to land.
                    if next < cells.count, next - tiles.count < 4 {
                        let (x, y) = cells[next]
                        next += 1
                        group.addTask { (x, y, try await canvas.mediaTile(itemId, versionId: versionId, level: level, x: x, y: y)) }
                    } else if let done = try await group.next() {
                        tiles.append((done.0, done.1, done.2))
                    }
                }
            }
        } catch {
            failure = ActionError.wrap(error).message
            return
        }
        let drawn = await Self.composite(tiles, size: CGSize(width: grid.width, height: grid.height), tile: tile, overlap: overlap)
        guard !Task.isCancelled else { return }
        image = drawn
    }

    /// The tiles decoded and drawn into one picture. A tile past the first in its row or column starts `overlap`
    /// pixels before its cell.
    @concurrent nonisolated private static func composite(_ tiles: [(x: Int, y: Int, data: Data)], size: CGSize, tile: Int, overlap: Int) async -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            for (x, y, data) in tiles {
                guard let piece = UIImage(data: data) else { continue }
                let origin = CGPoint(x: x * tile, y: y * tile)
                piece.draw(at: CGPoint(x: origin.x - (origin.x > 0 ? CGFloat(overlap) : 0), y: origin.y - (origin.y > 0 ? CGFloat(overlap) : 0)))
            }
        }
    }
}

/// A picture in an iPad's desk: the zoom reads its own viewport (`PictureZoom`), a pinch goes on from the last, keeps
/// the point under the fingers where it was, and never scrolls past the picture. Its state lives here alone, so a
/// phone's and the Duo's picture hold none of it.
private struct DeskPicture: View {
    let image: UIImage
    @State private var zoom: CGFloat = 1
    /// The zoom the pinch under way started from; nil between pinches.
    @State private var pinchFrom: CGFloat?
    @State private var scroll = PictureScroll()
    @State private var position = ScrollPosition(edge: .top)

    var body: some View {
        GeometryReader { proxy in
            ScrollView([.horizontal, .vertical]) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(width: PictureZoom.width(viewport: proxy.size.width, zoom: zoom))
            }
            .scrollPosition($position)
            .onScrollGeometryChange(for: PictureScroll.self) { PictureScroll($0) } action: { _, now in scroll = now }
            .gesture(
                MagnifyGesture()
                    .onChanged { value in pinch(value, image: image.size, width: proxy.size.width) }
                    .onEnded { _ in pinchFrom = nil }
            )
        }
    }

    /// One step of a pinch: the zoom from where it started, the scroll moved so the picture's point under the fingers
    /// stays there.
    private func pinch(_ value: MagnifyGesture.Value, image: CGSize, width: CGFloat) {
        let from = pinchFrom ?? zoom
        if pinchFrom == nil { pinchFrom = zoom }
        let next = PictureZoom.zoom(from: from, magnification: value.magnification)
        guard next != zoom, image.width > 0 else { return }
        let drawn = PictureZoom.width(viewport: width, zoom: next)
        let content = CGSize(width: drawn, height: drawn * image.height / image.width)
        let anchor = CGPoint(x: value.startLocation.x - scroll.inset.x, y: value.startLocation.y - scroll.inset.y)
        let target = PictureZoom.offset(scroll.offset, anchor: anchor, from: zoom, to: next, content: content, viewport: scroll.viewport)
        var quiet = Transaction()
        quiet.disablesAnimations = true
        withTransaction(quiet) {
            zoom = next
            position.scrollTo(point: target)
        }
    }

}

/// Where a picture's scroll stands: its offset from the picture's top leading corner, the size of what shows, and
/// the scroll's own insets (a pinch's place is read in the scroll's frame, which they are part of).
private nonisolated struct PictureScroll: Equatable {
    var offset: CGPoint = .zero
    var viewport: CGSize = .zero
    var inset: CGPoint = .zero

    init() {}

    init(_ geometry: ScrollGeometry) {
        let insets = geometry.contentInsets
        offset = CGPoint(x: geometry.contentOffset.x + insets.leading, y: geometry.contentOffset.y + insets.top)
        viewport = CGSize(
            width: max(0, geometry.containerSize.width - insets.leading - insets.trailing),
            height: max(0, geometry.containerSize.height - insets.top - insets.bottom))
        inset = CGPoint(x: insets.leading, y: insets.top)
    }
}

/// A picture read whole by its media token, decoded at the size a phone shows.
private struct TokenPicture: View {
    let client: EnvironmentClient
    let token: String
    @State private var image: UIImage?
    @State private var failure: String?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let failure {
                EmptyState("Can’t Show This", icon: .exclamationmarkTriangle, detail: failure)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task {
            guard image == nil else { return }
            do {
                let file = MediaFiles.file(item: "picture", version: token, ext: "img")
                // The picture is decoded from its copy, and the copy goes at once: what shows is in memory alone.
                defer { MediaFiles.remove(file) }
                if !FileManager.default.fileExists(atPath: file.path()) { try await client.work.canvas.mediaFile(token: token, to: file) }
                guard let picture = await Self.thumbnail(file) else {
                    failure = "The picture could not be read."
                    return
                }
                image = picture
            } catch {
                failure = ActionError.wrap(error).message
            }
        }
    }

    /// Decoded off the main actor at the size a phone shows, never whole: a 40 MP picture is 160 MB as pixels.
    @concurrent nonisolated private static func thumbnail(_ file: URL) async -> UIImage? {
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2048] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
        return UIImage(cgImage: picture)
    }
}
