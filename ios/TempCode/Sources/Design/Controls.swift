import SwiftUI

/// The desktop's segmented control in content: a `muted` track, a
/// `background` pill with no shadow under the chosen segment, gliding on the
/// layout spring. Solid in a glass bar too: never glass on glass. VoiceOver
/// reads it as the system's segmented picker, its title and its choices.
///
///     TCSegmented("View", selection: $tab, options: [(.all, "All"), (.unread, "Unread")])
struct TCSegmented<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [(Value, String)]
    @Namespace private var pill
    @Environment(\.accessibilityReduceMotion) private var reduced

    /// A segment's height inside the 32 pt track.
    private static var segment: CGFloat { ButtonMetrics.small - 2 * ButtonMetrics.segmentInset }

    init(_ title: String, selection: Binding<Value>, options: [(Value, String)]) {
        self.title = title
        _selection = selection
        self.options = options
    }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options.indices, id: \.self) { index in
                let value = options[index].0
                let words = options[index].1
                let chosen = value == selection
                Button {
                    withAnimation(reduced ? Motion.crossFade : Motion.layout) { selection = value }
                } label: {
                    Text(words)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(chosen ? Ink.foreground : Ink.muted)
                        // At a large text size the words grow the segment rather than clip.
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, ButtonMetrics.smallPadding)
                        .frame(maxWidth: .infinity, minHeight: Self.segment)
                        .frame(maxHeight: .infinity)
                        .background {
                            if chosen {
                                RoundedRectangle.corner(Radius.inside(Radius.row, padding: ButtonMetrics.segmentInset))
                                    .fill(Surface.background)
                                    // The pill glides; under Reduce Motion it cross-fades where it stands.
                                    .modifier(PillGlide(on: !reduced, namespace: pill))
                                    .allowsHitTesting(false)
                            }
                        }
                        // Each segment's own touch is 44 pt tall, inside the button, while the track stays 32 pt.
                        .contentShape(HitShape(radius: 0, outset: (Layout.hitTarget - Self.segment) / 2))
                }
                .buttonStyle(.plain)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(ButtonMetrics.segmentInset)
        .background(Surface.muted, in: RoundedRectangle.corner(Radius.row))
        .accessibilityRepresentation {
            Picker(title, selection: $selection) {
                ForEach(options.indices, id: \.self) { index in
                    Text(options[index].1).tag(options[index].0)
                }
            }
            .pickerStyle(.segmented)
        }
    }
}

/// The segmented pill's glide between segments, or nothing (a cross-fade in place) under Reduce Motion.
private struct PillGlide: ViewModifier {
    let on: Bool
    let namespace: Namespace.ID

    func body(content: Content) -> some View {
        if on {
            content.matchedGeometryEffect(id: "pill", in: namespace)
        } else {
            content.transition(.opacity)
        }
    }
}

/// An empty screen, the desktop's: at most a 20 pt muted glyph, a medium
/// title, one muted line, at most one button. The words are the screen's
/// own. Every `ContentUnavailableView` but the search form's becomes one.
///
///     EmptyState("No threads yet", icon: .bubbleLeft, detail: "Start one from the composer.")
///     EmptyState("Couldn’t load", icon: .exclamationmarkTriangle, detail: message) { Button("Retry") { … }.tcButton(.secondary, size: .small) }
struct EmptyState<Action: View>: View {
    let title: String
    var icon: Icon?
    var detail: String?
    let action: Action

    init(_ title: String, icon: Icon? = nil, detail: String? = nil, @ViewBuilder action: () -> Action) {
        self.title = title
        self.icon = icon
        self.detail = detail
        self.action = action()
    }

    var body: some View {
        VStack(spacing: Layout.emptyGap) {
            if let icon {
                Glyph(icon, size: .large)
                    .foregroundStyle(Ink.muted)
                    .padding(.bottom, Layout.emptyGap)
                    .accessibilityHidden(true)
            }
            Text(title)
                .textStep(.title, weight: .medium)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if let detail, !detail.isEmpty {
                Text(detail)
                    .textStep(.meta)
                    .multilineTextAlignment(.center)
            }
            action
                .padding(.top, Layout.emptyActionGap - Layout.emptyGap)
        }
        .padding(Layout.emptyPadding)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

extension EmptyState where Action == EmptyView {
    init(_ title: String, icon: Icon? = nil, detail: String? = nil) {
        self.init(title, icon: icon, detail: detail) { EmptyView() }
    }
}
