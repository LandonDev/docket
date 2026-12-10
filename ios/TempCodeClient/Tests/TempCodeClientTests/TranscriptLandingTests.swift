import Testing
@testable import TempCodeClient

@Suite struct TranscriptLandingTests {
    @Test func `a thread opens at the bottom unless the launch or tap named a row`() {
        #expect(TranscriptLanding.onOpen(targetSeq: nil, restoredAtLaunch: false) == .bottom)
        #expect(TranscriptLanding.onOpen(targetSeq: 812, restoredAtLaunch: false) == .row(812), "a search hit or a notification lands on its row")
        #expect(TranscriptLanding.onOpen(targetSeq: 812, restoredAtLaunch: false).seq == 812)
        #expect(TranscriptLanding.bottom.seq == nil)
    }

    @Test func `a cold launch that restores a pushed thread lands at the bottom, even when its route named a row`() {
        #expect(TranscriptLanding.onOpen(targetSeq: 812, restoredAtLaunch: true) == .bottom)
        #expect(TranscriptLanding.onOpen(targetSeq: nil, restoredAtLaunch: true) == .bottom)
    }

    @Test func `leaving the app scrolled up snaps the transcript to the bottom, so the return shows the latest`() {
        #expect(TranscriptLanding.snapsToBottom(enteringBackground: true, atBottom: false))
        #expect(!TranscriptLanding.snapsToBottom(enteringBackground: true, atBottom: true), "already at the bottom: nothing moves")
        #expect(!TranscriptLanding.snapsToBottom(enteringBackground: false, atBottom: false), "within a session the reader keeps their place and the Jump pill")
    }

    @Test func `a second row named to an open transcript lands on it; the same row or none changes nothing`() {
        #expect(TranscriptLanding.onRetarget(from: 120, to: 812) == .row(812))
        #expect(TranscriptLanding.onRetarget(from: nil, to: 812) == .row(812))
        #expect(TranscriptLanding.onRetarget(from: 812, to: 812) == nil)
        #expect(TranscriptLanding.onRetarget(from: 812, to: nil) == nil)
    }
}

@Suite struct LandingCoverTests {
    @Test func `only rows that have not landed are covered`() {
        #expect(LandingCover.covers(rows: 40, landed: false))
        #expect(!LandingCover.covers(rows: 40, landed: true))
        #expect(!LandingCover.covers(rows: 0, landed: false), "the bones and the empty state show at once")
    }

    @Test func `an open at the bottom shows within two points of it, or after 0.8 s wherever it is`() {
        #expect(!LandingCover.landed(gap: nil, waited: 0.1), "no list yet")
        #expect(!LandingCover.landed(gap: 340, waited: 0.1))
        #expect(LandingCover.landed(gap: 2, waited: 0.016))
        #expect(LandingCover.landed(gap: -1.5, waited: 0.016))
        #expect(LandingCover.landed(gap: 340, waited: 0.8))
        #expect(LandingCover.landed(gap: nil, waited: 0.8))
        #expect(LandingCover.rowPatience >= LandingCover.bottomPatience)
    }
}
