import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

/// What keeps Today cheap (Work/Today/TodayReads.swift, TodayWords.swift): the feed's inputs build one page, the
/// jobs and each sector's job are made once per change of hosts, and a row's time comes from a kept formatter,
/// each saying what it said before.
@MainActor
struct TodaySpeedTests {
    typealias S = TodayStoreTests

    func store() -> TodayStore {
        TodayStore(cache: TodayBookCache(), calendar: S.cal, now: S.now)
    }

    @Test func `the feed's inputs given together build one page`() {
        let store = store()
        store.update(hosts: [S.on("box")])
        let before = store.builds
        store.together {
            store.tick(now: S.now + 61_000)
            store.update(hosts: [S.on("box"), S.on("mac")])
        }
        #expect(store.builds == before + 1)
        #expect(store.now == S.now + 61_000)
    }

    @Test func `each sector's job is TodayJobs' pick, made again when the hosts change`() {
        let store = store()
        store.update(hosts: [S.on("mac", open: false), S.on("box")])
        #expect(store.jobBySector["purdue"] == TodayJobs(store.jobs).of("purdue"))
        #expect(store.jobBySector["purdue"]?.environmentId == "box")
        #expect(store.jobBySector["ref"] == nil)
        store.update(hosts: [S.on("mac", open: false)])
        #expect(store.jobs.map(\.environmentId) == ["mac"])
        #expect(store.jobBySector["purdue"]?.environmentId == "mac")
    }

    @Test func `a kept formatter says what a fresh one does`() {
        let at = S.now
        for template in ["EEE", "MMMd", "MMMdy", "jmm"] {
            let fresh = DateFormatter()
            fresh.calendar = S.cal
            fresh.timeZone = S.cal.timeZone
            fresh.locale = S.cal.locale
            fresh.setLocalizedDateFormatFromTemplate(template)
            #expect(TodayWords.format(at, template, S.cal) == fresh.string(from: TodayModel.date(at)))
        }
    }
}
