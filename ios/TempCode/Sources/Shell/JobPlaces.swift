import LifeKit
import SwiftUI
import TempCodeClient
import TempCodeContract

/// A job's own places at the head of its page, a mark over a word, four across: the six he opens most and More, whose
/// menu holds the rest. At accessibility sizes they are rows, since four words across no longer fit. While LifeOS is
/// out of reach its places read muted.
struct JobPlaces: View {
    let client: EnvironmentClient
    let workspace: WorkspaceMeta
    let dimmed: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let places = JobPlace.of(client, workspace)
        if typeSize.isAccessibilitySize {
            ForEach(places.first + places.more) { place in
                WorkViewRow(title: place.title, icon: place.icon, route: place.route, id: place.id, quiet: dimmed && place.life)
            }
        } else {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 4), spacing: 0) {
                ForEach(places.first) { JobPlaceButton(place: $0, quiet: dimmed && $0.life) }
                JobMore(places: places.more)
            }
            // The outer marks' words reach the text edge, not the tiles' own edges.
            .padding(.horizontal, -Layout.rowGap)
            .padding(.vertical, Layout.rowVertical)
            .tcRow()
        }
    }
}

/// One of a job's places: what it is called, and what its press opens.
struct JobPlace: Identifiable, Equatable {
    let id: String
    let title: String
    let icon: Icon
    let route: Route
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
            shown.map(life) + [place(.files), place(.people), JobPlace(id: "work-view-outbox", title: WorkPlace.outbox.title, icon: WorkPlace.outbox.icon, route: .place(.outbox)), place(.messages)],
            LifeViewScreen.Kind.allCases.filter { !shown.contains($0) }.map(life)
                + [view("money", "Money", .dollarsignCircle), view("plays", "Plays", .playSquareStack), view("routines", "Routines", .clock), view("forms", "Forms", .listClipboard),
                   JobPlace(id: "house-rules-row", title: "House Rules", icon: .listBulletRectangle, route: .houseRules(environmentId: env, workspaceId: workspace.id))]
        )
    }
}

private struct JobPlaceButton: View {
    @Environment(ShellNavigator.self) private var navigator
    let place: JobPlace
    let quiet: Bool

    var body: some View {
        Button { navigator.open(place.route) } label: { JobPlaceLabel(title: place.title, icon: place.icon, quiet: quiet) }
            .buttonStyle(.pressable)
            .accessibilityAddTraits(.isLink)
            .accessibilityIdentifier(place.id)
    }
}

private struct JobMore: View {
    @Environment(ShellNavigator.self) private var navigator
    let places: [JobPlace]

    var body: some View {
        Menu {
            ForEach(places) { place in
                Button(place.title, icon: place.icon) { navigator.open(place.route) }
            }
        } label: {
            JobPlaceLabel(title: "More", icon: .ellipsis, quiet: false)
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
        .frame(maxWidth: .infinity, minHeight: 60)
        .contentShape(Rectangle())
    }
}
