import Testing
@testable import TempCodeClient

@Suite struct ActivityRenewalTests {
    @Test func `the system's end while a thread runs starts a new activity`() {
        #expect(ActivityRenewal.next(.ended, ours: false, live: true) == .restart)
    }

    @Test func `the system's end with nothing running forgets the activity`() {
        #expect(ActivityRenewal.next(.ended, ours: false, live: false) == .forget)
    }

    @Test func `the person's swipe stays gone though the thread runs`() {
        #expect(ActivityRenewal.next(.dismissed, ours: false, live: true) == .dismissed)
    }

    @Test(arguments: [ActivityRenewal.Change.active, .stale, .ended, .dismissed])
    func `an activity the app ended itself is left alone`(change: ActivityRenewal.Change) {
        #expect(ActivityRenewal.next(change, ours: true, live: true) == .stay)
    }

    @Test func `a running or stale activity needs nothing`() {
        #expect(ActivityRenewal.next(.active, ours: false, live: true) == .stay)
        #expect(ActivityRenewal.next(.stale, ours: false, live: true) == .stay)
    }
}
