import LifeKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// A job's own places at the head of its page (`PlaceTiles`). While LifeOS is out of reach its places read muted.
struct JobPlaces: View {
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    let dimmed: Bool
    /// The page presents it: a sheet on rows would be one a row.
    @Binding var showsResources: Bool
    @Environment(ShellNavigator.self) private var navigator

    var body: some View {
        let places = JobPlace.of(client, workspace)
        PlaceTiles(first: places.first, more: places.more, dimmed: dimmed, open: go)
    }

    private func go(_ place: JobPlace) {
        if let route = place.route { navigator.open(route) } else { showsResources = true }
    }
}

/// Places over a page's own rows, a mark over a word: four across in two lines, the seven he opens most and More, whose
/// menu holds the rest. At accessibility sizes four words no longer fit across, and the places take one line that scrolls
/// sideways, all of them in it, so the page's rows still start high.
struct PlaceTiles: View {
    let first: [JobPlace]
    let more: [JobPlace]
    /// LifeOS is out of reach: the places that read it are muted.
    var dimmed = false
    let open: (JobPlace) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            ScrollView(.horizontal) {
                HStack(spacing: Layout.headingAbove) { tiles(first + more, whole: true) }
                    .padding(.horizontal, Layout.textEdge)
            }
            .scrollIndicators(.hidden)
            .padding(.horizontal, -Layout.textEdge)
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
        } else {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 4), spacing: 0) {
                tiles(first, whole: false)
                if !more.isEmpty { JobMore(places: more, open: open) }
            }
            // The outer marks' words reach the text edge, not the tiles' own edges.
            .padding(.horizontal, -Layout.rowGap)
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
        }
    }

    private func tiles(_ places: [JobPlace], whole: Bool) -> some View {
        ForEach(places) { place in
            JobPlaceButton(place: place, quiet: dimmed && place.life, whole: whole) { open(place) }
        }
    }
}

/// One of a job's places: what it is called, and what its press opens.
struct JobPlace: Identifiable, Equatable {
    let id: String
    let title: String
    let icon: Icon
    /// Nil for Resources, a sheet over the page.
    let route: Route?
    /// It reads LifeOS.
    var life = false
    /// What waits there, beside its mark.
    var count = 0

    static func of(_ client: EnvironmentClient, _ workspace: WorkspaceMeta) -> (first: [JobPlace], more: [JobPlace]) {
        let env = client.environment.id
        let job = ProjectPairs.key(env, workspace)
        func life(_ kind: LifeViewScreen.Kind) -> JobPlace {
            JobPlace(id: "work-view-\(kind.rawValue)", title: kind.title, icon: kind.icon, route: .workView(environmentId: env, workspaceId: workspace.id, view: kind.rawValue), life: true)
        }
        func view(_ view: String, _ title: String, _ icon: Icon) -> JobPlace {
            JobPlace(id: "work-view-\(view)", title: title, icon: icon, route: .workView(environmentId: env, workspaceId: workspace.id, view: view))
        }
        func place(_ place: WorkPlace) -> JobPlace {
            JobPlace(id: "work-view-\(place.rawValue)", title: place.title, icon: place.icon, route: .place(place, job: job))
        }
        let shown: [LifeViewScreen.Kind] = [.mail, .tasks, .agenda]
        return (
            shown.map(life) + [place(.files), place(.people), JobPlace(id: "work-view-outbox", title: WorkPlace.outbox.title, icon: WorkPlace.outbox.icon, route: .place(.outbox)),
                                JobPlace(id: "job-resources", title: "Resources", icon: .shippingbox, route: nil)],
            LifeViewScreen.Kind.allCases.filter { !shown.contains($0) }.map(life)
                + [place(.messages), view("money", "Money", .dollarsignCircle), view("plays", "Plays", .playSquareStack), view("routines", "Routines", .clock), view("forms", "Forms", .listClipboard),
                   JobPlace(id: "house-rules-row", title: "House Rules", icon: .listBulletRectangle, route: .houseRules(environmentId: env, workspaceId: workspace.id))]
        )
    }
}

private struct JobPlaceButton: View {
    let place: JobPlace
    let quiet: Bool
    let whole: Bool
    let open: () -> Void

    var body: some View {
        Button(action: open) { JobPlaceLabel(title: place.title, icon: place.icon, quiet: quiet, count: place.count, whole: whole) }
            .buttonStyle(.pressable)
            .accessibilityLabel(place.count > 0 ? "\(place.title), \(place.count) held" : place.title)
            .accessibilityAddTraits(.isLink)
            .accessibilityIdentifier(place.id)
    }
}

private struct JobMore: View {
    let places: [JobPlace]
    let open: (JobPlace) -> Void

    var body: some View {
        Menu {
            ForEach(places) { place in
                Button(place.title, icon: place.icon) { open(place) }
            }
        } label: {
            JobPlaceLabel(title: "More", icon: .ellipsis, quiet: false)
        }
        .buttonStyle(.pressable)
        .accessibilityIdentifier("job-more")
    }
}

/// The mark over its word, centred in its quarter of the row, the whole quarter its hit area; `whole` is a tile of the
/// line that scrolls, as wide as its word.
private struct JobPlaceLabel: View {
    let title: String
    let icon: Icon
    let quiet: Bool
    var count = 0
    var whole = false
    @ScaledMetric(relativeTo: .subheadline) private var mark: CGFloat = Layout.glyphWidth

    var body: some View {
        VStack(spacing: Layout.tagGap) {
            Glyph(icon)
                .foregroundStyle(quiet ? Ink.muted : Ink.foreground)
                .frame(width: mark, height: mark)
                .overlay(alignment: .trailing) {
                    if count > 0 {
                        // Beside the mark, which stays centred over its word.
                        Text(count, format: .number)
                            .textStep(.stamp)
                            .fixedSize()
                            .alignmentGuide(.trailing) { $0[.leading] - Layout.tagGap }
                    }
                }
            Text(title)
                .textStep(.meta)
                .lineLimit(1)
                .minimumScaleFactor(whole ? 1 : 0.8)
                .fixedSize(horizontal: whole, vertical: false)
        }
        .frame(maxWidth: whole ? nil : .infinity, minHeight: Layout.placeHeight)
        .contentShape(Rectangle())
    }
}
