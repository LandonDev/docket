import SwiftUI
import TempCodeClient

/// One notice at the top of Home for a host that is not plainly connected:
/// its name, what is happening, and the one action that helps (Retry, or
/// Sign In Again when the key was refused). Under the name, the words without
/// it (`ConnectionFact`, the desktop's `linkFact`). One group (`tcGroup`: the card with
/// its hairline on a page) with the pill inside it; never a blank screen. `trailing` is a sibling's mark
/// (the deploy drift), between the words and the pill.
struct HostStatusRow: View {
    let client: EnvironmentClient
    var trailing: AnyView?
    let pairAgain: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let status = client.status
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 10) {
                    words(status)
                    HStack(spacing: 12) {
                        trailing
                        action(status)
                    }
                }
            } else {
                HStack(alignment: .center, spacing: 12) {
                    words(status)
                    Spacer(minLength: 8)
                    trailing
                    action(status)
                }
            }
        }
        .padding(.horizontal, CardMetrics.padding.leading)
        .padding(.vertical, Layout.rowGap)
        .frame(maxWidth: .infinity, minHeight: Layout.rowHeight, alignment: .leading)
        .tcGroup()
        .accessibilityElement(children: .contain)
    }

    private func words(_ status: EnvironmentStatus) -> some View {
        let tone = HostTone(status)
        let failed = HomeHostDot.failed(tone)
        return HStack(alignment: .firstTextBaseline, spacing: Layout.rowGap) {
            Group {
                if failed {
                    // A refused key is a failure: the failure mark, its reason in the destructive ink.
                    Glyph(.exclamationmarkCircle, size: .small)
                        .foregroundStyle(Tint.destructive)
                } else {
                    Circle()
                        // Quiet while the link comes back: amber is for what needs him (`HomeHostDot.color`).
                        .fill(HomeHostDot.color(tone))
                        .frame(width: Layout.dotSize, height: Layout.dotSize)
                        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                }
            }
            .frame(width: Layout.markWidth)
            VStack(alignment: .leading, spacing: 1) {
                Text(client.environment.name)
                    .textStep(.title, weight: .medium)
                    .lineLimit(1)
                // The line above names the computer: the words without the name, the desktop's `linkFact`.
                Text(ConnectionFact.text(for: status))
                    .textStep(.meta, tint: failed ? Tint.destructiveText : nil)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private func action(_ status: EnvironmentStatus) -> some View {
        if !RelayWords.showsRetry(for: client) {
            // Thread 29: a lane the box holds has no Retry; the box retries the link.
            EmptyView()
        } else if status.transport == .unauthorized {
            PillButton(HostFix.pairAgain.title, action: pairAgain)
        } else if ConnectionFact.offersRetry(status) {
            PillButton("Retry") { Task { await client.retry() } }
        }
    }
}
