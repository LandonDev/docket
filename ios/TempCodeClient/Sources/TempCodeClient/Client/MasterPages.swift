import Foundation
import Observation
import TempCodeContract

/// What one master's board leads to beyond its threads: its run plan and what its sister answered. Read as the board
/// shows and at its renewal; the plan again when the host says it moved. Reading only: the phone starts, asks and
/// changes nothing here (docs/agents/run-plan.md, docs/agents/sister.md). Memory only.
@MainActor @Observable
public final class MasterPages {
    /// The plan as last read; nil before the first answer, and on a host that keeps none.
    public internal(set) var plan: RunPlanAnswer?
    /// Her answers as last read; nil before the first answer, and on a host that lets this key read none.
    public internal(set) var sister: SisterAnswers?
    /// The last read of the page he has open came back with nothing: it says so in place of an empty page.
    public internal(set) var failed = false

    /// A plan read is out, and whether the host said it moved meanwhile: one more goes once it ends.
    @ObservationIgnored var reading = false
    @ObservationIgnored var again = false

    public init() {}

    /// She has been asked something: her row shows.
    public var hasAnswers: Bool { sister?.exchanges.isEmpty == false }

    /// Her newest answer is under way.
    public var answering: Bool { sister?.exchanges.last.map { [.queued, .reading, .answering].contains($0.state) } ?? false }
}

extension EnvironmentClient {
    public func pages(of masterId: String) -> MasterPages {
        if let held = masterPages[masterId] { return held }
        let made = MasterPages()
        masterPages[masterId] = made
        return made
    }

    /// Everything the board's rows under Needs you are drawn from, together.
    public func loadPages(_ masterId: String) async {
        async let plan: Void = loadPlan(masterId)
        async let sister: Void = loadSister(masterId)
        _ = await (plan, sister)
    }

    /// `runPlan.get`. A push that lands while a read is out never starts it again: one more goes once it ends.
    public func loadPlan(_ masterId: String) async {
        let pages = pages(of: masterId)
        guard !pages.reading else { return pages.again = true }
        pages.reading = true
        repeat {
            pages.again = false
            do {
                let answer = try await request(Methods.RunPlanGet.self, .init(masterId: masterId))
                if pages.plan != answer { pages.plan = answer }
                if pages.failed { pages.failed = false }
            } catch {
                if pages.plan == nil, !pages.failed { pages.failed = true }
                pages.again = false
            }
        } while pages.again
        pages.reading = false
    }

    /// `sister.get`: her newest answers. It asks her nothing.
    public func loadSister(_ masterId: String) async {
        guard let answers = try? await request(Methods.SisterGet.self, .init(masterId: masterId)) else { return }
        let pages = pages(of: masterId)
        if pages.sister != answers { pages.sister = answers }
    }

    /// The host said a master's plan moved: read again where one was read before and the push names another.
    func planMoved(_ masterId: String, _ moved: (RunPlanAnswer) -> Bool) {
        guard let pages = masterPages[masterId], let held = pages.plan, moved(held) else { return }
        Task { [weak self] in await self?.loadPlan(masterId) }
    }
}
