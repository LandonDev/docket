import Testing
@testable import TempCodeClient

@Suite struct BoardLiveTests {
    private let t0 = 1_000_000

    /// A gate whose board has been read: the reads answered long before `t0`.
    private func read() -> BoardLive {
        var gate = BoardLive()
        gate.caught(.board, now: 0)
        gate.caught(.timeline, now: 0)
        return gate
    }

    private func places(_ rows: [String], in section: String = "w") -> [BoardLive.Place] {
        rows.map { BoardLive.Place(section: section, id: $0) }
    }

    @Test("nothing moves until the board has stood a moment, and nothing once it has left him") func opening() {
        var gate = read()
        #expect(!gate.live(now: t0))
        gate.opened(now: t0)
        #expect(!gate.live(now: t0))
        #expect(!gate.live(now: t0 + BoardLive.openMs - 1))
        #expect(gate.live(now: t0 + BoardLive.openMs))
        gate.closed()
        #expect(!gate.live(now: t0 + 60_000))
    }

    @Test("a change just after his touch or his scroll is his own act") func hisOwnAct() {
        var gate = read()
        gate.opened(now: t0)
        let later = t0 + 10_000
        #expect(gate.live(now: later, touchedAt: later - BoardLive.inputMs))
        #expect(!gate.live(now: later, touchedAt: later - BoardLive.inputMs + 1))
        gate.input(now: later)
        #expect(!gate.live(now: later + BoardLive.inputMs - 1))
        #expect(gate.live(now: later + BoardLive.inputMs))
        // An older stamp never moves the clock back.
        gate.input(now: later - 5_000)
        #expect(!gate.live(now: later + BoardLive.inputMs - 1))
    }

    @Test("what arrives as the app comes forward is catching up, not news") func catchingUp() {
        var gate = read()
        gate.opened(now: t0)
        let back = t0 + 600_000
        gate.shown(now: back)
        #expect(!gate.live(now: back + BoardLive.catchUpMs - 1))
        #expect(gate.live(now: back + BoardLive.catchUpMs))
    }

    @Test("the answer to his own request never moves, however late it comes") func ownRequest() {
        var gate = read()
        gate.opened(now: t0)
        gate.asked()
        // Out for half a minute: still his.
        #expect(!gate.live(now: t0 + 30_000))
        gate.answered(now: t0 + 30_000)
        #expect(!gate.live(now: t0 + 30_000 + BoardLive.inputMs - 1))
        #expect(gate.live(now: t0 + 30_000 + BoardLive.inputMs))
        // Two out: both must answer.
        gate.asked()
        gate.asked()
        gate.answered(now: t0 + 40_000)
        #expect(!gate.live(now: t0 + 50_000))
        gate.answered(now: t0 + 50_000)
        #expect(gate.live(now: t0 + 50_000 + BoardLive.inputMs))
    }

    @Test("nothing is news until the board has been read, however long the read takes, nor as what it brought is drawn") func caughtUp() {
        var gate = BoardLive()
        gate.opened(now: t0)
        // A first read that takes a minute: the time gates passed long ago, and still nothing moves.
        #expect(!gate.live(now: t0 + 60_000))
        gate.caught(.board, now: t0 + 60_000)
        #expect(!gate.live(now: t0 + 61_000))
        gate.caught(.timeline, now: t0 + 61_000)
        // What the read brought is drawn now: still.
        #expect(!gate.live(now: t0 + 61_000 + BoardLive.inputMs - 1))
        #expect(gate.live(now: t0 + 61_000 + BoardLive.inputMs))
        // The host back in reach: both reads are owed again, and a slow one keeps the gate shut.
        gate.owe(.board)
        gate.owe(.timeline)
        #expect(!gate.live(now: t0 + 200_000))
        gate.caught(.timeline, now: t0 + 200_000)
        #expect(!gate.live(now: t0 + 300_000))
        gate.caught(.board, now: t0 + 300_000)
        #expect(gate.live(now: t0 + 300_000 + BoardLive.inputMs))
        // A read that was not owed (the batch moved, a renewal) is the news itself: it shuts nothing.
        gate.caught(.board, now: t0 + 400_000)
        gate.caught(.timeline, now: t0 + 400_000)
        #expect(gate.live(now: t0 + 400_000 + 1))
    }

    @Test("a row that changes section is a crosser, and its change is drawn in place; one that stays or is new is not") func crossers() {
        let old = places(["a", "b"], in: "working") + places(["c"], in: "landed")
        let new = places(["b"], in: "working") + places(["a", "c"], in: "landed") + places(["d"], in: "waiting")
        #expect(BoardLive.crossers(old: old, new: new) == ["a"])
        #expect(BoardLive.crossers(old: nil, new: new).isEmpty)
        #expect(BoardLive.crossers(old: new, new: new).isEmpty)
        // A change that only reorders a section, or brings a new row, has none: its rows keep their travel.
        let reordered = places(["b", "a"], in: "working") + places(["c"], in: "landed")
        #expect(BoardLive.crossers(old: old, new: reordered).isEmpty)
        #expect(BoardLive.arrival(old: old, new: reordered))
    }

    @Test("a reorder inside one section is drawn in place, as a section change is; a row that only comes or goes travels") func reorders() {
        let old = places(["a", "b", "c"], in: "working") + places(["d", "e"], in: "landed")
        // A sort by finish inside Landed, and inside Working: the rows would slide through each other.
        #expect(BoardLive.reordered(old: old, new: places(["a", "b", "c"], in: "working") + places(["e", "d"], in: "landed")))
        #expect(BoardLive.inPlace(old: old, new: places(["b", "a", "c"], in: "working") + places(["d", "e"], in: "landed")))
        // A row lands (crosses) with Landed's order kept: in place too.
        #expect(BoardLive.inPlace(old: old, new: places(["b", "c"], in: "working") + places(["a", "d", "e"], in: "landed")))
        // A row that comes or goes, the others in their order: it travels.
        #expect(!BoardLive.inPlace(old: old, new: places(["a", "c"], in: "working") + places(["d", "e"], in: "landed")))
        #expect(!BoardLive.inPlace(old: old, new: places(["a", "n", "b", "c"], in: "working") + places(["d", "e"], in: "landed")))
        #expect(!BoardLive.inPlace(old: nil, new: old))
    }

    @Test("rows travel for an arrival, and come in still at a first draw or when more than three are new") func arrivals() {
        #expect(!BoardLive.arrival(old: nil, new: places(["a", "b"])))
        #expect(!BoardLive.arrival(old: [], new: places(["a", "b"])))
        #expect(!BoardLive.arrival(old: places(["a", "b"]), new: places(["a", "b"])))
        // A row that moved, a row that left, up to three that came.
        #expect(BoardLive.arrival(old: places(["a", "b"]), new: places(["b", "a"])))
        #expect(BoardLive.arrival(old: places(["a", "b"]), new: places(["a"])))
        #expect(BoardLive.arrival(old: places(["a"]), new: places(["x", "y", "z", "a"])))
        #expect(!BoardLive.arrival(old: places(["a"]), new: places(["w", "x", "y", "z", "a"])))
        // The board's only Working row lands: the ids read the same, its section does not.
        #expect(BoardLive.arrival(old: places(["a"], in: "working"), new: places(["a"], in: "landed")))
    }
}
