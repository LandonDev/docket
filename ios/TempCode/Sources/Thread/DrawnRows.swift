import SwiftUI
import TempCodeClient
import UIKit

extension View {
    /// DEBUG, under `TC_TEST_DRAWN_ROWS`: notes how tall this row's own content is, so the drawn-rows proof can hold it
    /// against the height of the cell it is drawn in. A Release build and every other launch return the view untouched.
    @ViewBuilder
    func drawnRowProbe(_ id: TranscriptRowID) -> some View {
        #if DEBUG
        if TestHooks.drawnRows {
            onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in DrawnRows.shared.content[id] = height }
        } else {
            self
        }
        #else
        self
        #endif
    }
}

#if DEBUG
/// The drawn-rows proof (`TC_TEST_DRAWN_ROWS=1`, scripts/ios-sim-proof.sh `replies_set`): what the list has on the glass,
/// read from the layers twenty times a second, so rows over each other are a number of points. Documents/drawn-rows.json
/// holds one line per change:
/// `t` ms since the launch, `phase` (active, inactive, background), `offset`, `end` (points from the list's bottom
/// edge to its content's end), `bottom` (the reader is at the bottom), `count` rows in the window, `again` how many
/// replies stand in it twice, and `cells`: item, row key, top on the screen, height, the height of its content, and
/// `want`, the height the list would give the row if it asked again now: a cell that kept an old height differs from
/// it, whether its words hang over or were cut short. `spill` is how far what the cell draws reaches past it. Both are
/// read under the cell's own clip, which would hide the fault they look for.
/// A cell the list no longer counts among its rows and still draws has item -1. scripts/lib/drawn_rows_check.py reads it.
@MainActor
final class DrawnRows {
    static let shared = DrawnRows()

    struct Cell: Codable, Equatable {
        var item: Int
        var key: Int
        var top: Double
        var height: Double
        var content: Double
        var want: Double
        /// How far what the cell draws reaches past it, above or below.
        var spill: Double
    }

    struct Sample: Codable, Equatable {
        var t: Int
        var phase: String
        var offset: Double
        var end: Double
        var bottom: Bool
        var count: Int
        var again: Int
        var cells: [Cell]
    }

    var content: [TranscriptRowID: CGFloat] = [:]
    private var samples: [Sample] = []
    private var written = Date.distantPast
    private let launched = Date()

    /// Samples until the task ends. `rows` is the window as the last pass drew it, `lead` the rows the list holds above it.
    func run(list: @escaping () -> UIScrollView?, window: @escaping () -> (rows: [TranscriptRowModel], lead: Int), atBottom: @escaping () -> Bool) async {
        while !Task.isCancelled {
            if let list = list() as? UICollectionView {
                let (rows, lead) = window()
                note(sample(list, rows: rows, lead: lead, atBottom: atBottom()))
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }

    private func note(_ next: Sample) {
        var last = samples.last
        last?.t = next.t
        guard last != next else { return }
        samples.append(next)
        if samples.count > 6_000 { samples.removeFirst(samples.count - 6_000) }
        guard Date().timeIntervalSince(written) > 0.5 else { return }
        write()
    }

    private func write() {
        written = Date()
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let data = try? JSONEncoder().encode(samples) else { return }
        try? data.write(to: documents.appending(path: "drawn-rows.json"), options: .atomic)
    }

    private func sample(_ list: UICollectionView, rows: [TranscriptRowModel], lead: Int, atBottom: Bool) -> Sample {
        let offset = list.layer.presentation()?.bounds.origin.y ?? list.contentOffset.y
        var cells: [Cell] = []
        // Every cell the list still draws, the ones it has let go of too: a cell left behind is drawn over the rows.
        for case let cell as UICollectionViewCell in list.subviews where !cell.isHidden && cell.alpha > 0.01 {
            let frame = (cell.layer.presentation() ?? cell.layer).frame
            guard frame.maxY > offset, frame.minY < offset + list.bounds.height else { continue }
            let item = list.visibleCells.contains(cell) ? list.indexPath(for: cell)?.item ?? -1 : -1
            let row = rows.indices.contains(item - lead) ? rows[item - lead] : nil
            cells.append(Cell(item: item, key: row?.id.key ?? -1, top: tenths(frame.minY - offset), height: tenths(frame.height),
                              content: tenths(row.flatMap { content[$0.id] } ?? 0),
                              want: tenths(Self.want(cell, in: list) ?? frame.height),
                              spill: tenths(Self.spill(cell.layer.presentation() ?? cell.layer))))
        }
        cells.sort { ($0.top, $0.item) < ($1.top, $1.item) }
        var said: Set<String> = []
        var again = 0
        for row in rows {
            guard case .item(let entry) = row, case .assistant(let block) = entry.item, block.text.count > 40 else { continue }
            if !said.insert(block.text).inserted { again += 1 }
        }
        let phase = switch UIApplication.shared.applicationState {
        case .active: "active"
        case .inactive: "inactive"
        case .background: "background"
        @unknown default: "unknown"
        }
        let inset = list.adjustedContentInset
        return Sample(t: Int(Date().timeIntervalSince(launched) * 1000), phase: phase, offset: tenths(offset),
                      end: tenths(max(-inset.top, list.contentSize.height + inset.bottom - list.bounds.height) - offset),
                      bottom: atBottom, count: rows.count, again: again, cells: cells)
    }

    /// What the list's own sizing answers for the cell as it is now; nil for a cell the list has let go of.
    private static func want(_ cell: UICollectionViewCell, in list: UICollectionView) -> CGFloat? {
        guard let path = list.indexPath(for: cell), let held = list.layoutAttributesForItem(at: path)?.copy() as? UICollectionViewLayoutAttributes else { return nil }
        // The cell's own frame against what it wants: a glide under way shows in the layer, not here.
        return cell.preferredLayoutAttributesFitting(held).size.height - cell.bounds.height + (cell.layer.presentation() ?? cell.layer).frame.height
    }

    /// Read from the layers as they stand on the glass: a table still fading in a cell that has shrunk to one line is
    /// drawn over the rows below it, which no cell's frame shows. A clip on the way cuts what it holds.
    private static func spill(_ cell: CALayer) -> CGFloat {
        func reach(_ layer: CALayer, clip: CGRect, opacity: Float) -> CGFloat {
            let opacity = opacity * layer.opacity
            guard !layer.isHidden, opacity > 0.05 else { return 0 }
            let frame = cell.convert(layer.bounds, from: layer)
            var worst: CGFloat = 0
            let drawn = frame.intersection(clip)
            if layer.contents != nil || (layer.backgroundColor?.alpha ?? 0) > 0.02 || layer is CAShapeLayer, drawn.height > 0.5, drawn.width > 0.5 {
                worst = max(-drawn.minY, drawn.maxY - cell.bounds.height)
            }
            let inner = layer.masksToBounds ? drawn : clip
            guard !inner.isNull else { return max(0, worst) }
            for child in layer.sublayers ?? [] { worst = max(worst, reach(child, clip: inner, opacity: opacity)) }
            return max(0, worst)
        }
        return (cell.sublayers ?? []).map { reach($0, clip: .infinite, opacity: 1) }.max() ?? 0
    }

    private func tenths(_ value: CGFloat) -> Double { (Double(value) * 10).rounded() / 10 }
}
#endif
