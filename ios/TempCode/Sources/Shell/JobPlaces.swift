import LifeKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// A job's own places at the head of its page, a mark over a word, four across: the seven he opens most and More, whose
/// menu holds the rest. At accessibility sizes the same eight are rows, since four words across no longer fit. While LifeOS is
/// out of reach its places read muted.
struct JobPlaces: View {
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    let dimmed: Bool
    /// The page presents it: a sheet on rows would be one a row.
    @Binding var showsResources: Bool
    @Environment(ShellNavigator.self) private var navigator
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let places = JobPlace.of(client, workspace)
        if typeSize.isAccessibilitySize {
            ForEach(places.first) { place in
                WorkViewRow(title: place.title, icon: place.icon, id: place.id, quiet: dimmed && place.life) { open(place) }
            }
            JobMore(places: places.more, open: open).tcRow()
        } else {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 4), spacing: 0) {
                ForEach(places.first) { place in JobPlaceButton(place: place, quiet: dimmed && place.life) { open(place) } }
                JobMore(places: places.more, open: open)
            }
            // The outer marks' words reach the text edge, not the tiles' own edges.
            .padding(.horizontal, -Layout.rowGap)
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
        }
    }

    private func open(_ place: JobPlace) {
        if let route = place.route { navigator.open(route) } else { showsResources = true }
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
    let open: () -> Void

    var body: some View {
        Button(action: open) { JobPlaceLabel(title: place.title, icon: place.icon, quiet: quiet) }
            .buttonStyle(.pressable)
            .accessibilityAddTraits(.isLink)
            .accessibilityIdentifier(place.id)
    }
}

private struct JobMore: View {
    let places: [JobPlace]
    let open: (JobPlace) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Menu {
            ForEach(places) { place in
                Button(place.title, icon: place.icon) { open(place) }
            }
        } label: {
            if typeSize.isAccessibilitySize {
                WorkViewRowLabel(title: "More", icon: .ellipsis, quiet: false)
            } else {
                JobPlaceLabel(title: "More", icon: .ellipsis, quiet: false)
            }
        }
        .buttonStyle(.pressable)
        .accessibilityIdentifier("job-more")
    }
}

/// The mark over its word, centred in its quarter of the row, the whole quarter its hit area.
private struct JobPlaceLabel: View {
    let title: String
    let icon: Icon
    let quiet: Bool
    @ScaledMetric(relativeTo: .subheadline) private var mark: CGFloat = Layout.glyphWidth

    var body: some View {
        VStack(spacing: Layout.tagGap) {
            Glyph(icon)
                .foregroundStyle(quiet ? Ink.muted : Ink.foreground)
                .frame(width: mark, height: mark)
            Text(title)
                .textStep(.meta)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, minHeight: Layout.placeHeight)
        .contentShape(Rectangle())
    }
}
