import Testing
import TempCodeContract
@testable import TempCodeClient

/// The desktop's status table (`threadStateOf`, STATUS_TONE in components/ui/status.tsx) as the phone draws it.
@Suite struct StatusMarkTests {
    @Test func `working and starting are the spinner in foreground`() {
        #expect(StatusMark.of(status: .running) == .spinner)
        #expect(StatusMark.of(status: .starting) == .spinner)
        #expect(StatusMark.spinner.tone == .foreground)
    }

    @Test func `a live row is the spinner whatever its status says`() {
        #expect(StatusMark.of(status: .idle, running: true) == .spinner)
        #expect(StatusMark.of(status: .waiting, running: true) == .spinner)
        #expect(StatusMark.label(status: .starting, running: true) == StatusWord.working)
    }

    @Test func `only needs you and failed are loud`() {
        #expect(StatusMark.of(status: .waiting).tone == .warning)
        #expect(StatusMark.of(status: .error).tone == .destructive)
        for status in [SessionStatus.paused, .queued, .stopped, .watching] {
            #expect(StatusMark.of(status: status).tone == .muted)
        }
        #expect(StatusMark.of(status: .idle, planReady: true).tone == .muted)
    }

    @Test func `each quiet state has its own mark`() {
        #expect(StatusMark.of(status: .paused) == .paused)
        #expect(StatusMark.of(status: .queued) == .queued)
        #expect(StatusMark.of(status: .stopped) == .stopped)
        #expect(StatusMark.of(status: .watching) == .watching)
    }

    @Test func `done and idle show nothing at rest`() {
        #expect(StatusMark.of(status: .done) == .none)
        #expect(StatusMark.of(status: .idle) == .none)
        #expect(StatusMark.of(status: .unknown("later")) == .none)
        #expect(StatusMark.label(status: .idle) == "")
    }

    @Test func `plan ready wins short of a live thread, a question or a failure`() {
        #expect(StatusMark.of(status: .idle, planReady: true) == .planReady)
        #expect(StatusMark.of(status: .paused, planReady: true) == .planReady)
        #expect(StatusMark.of(status: .done, planReady: true) == .planReady)
        #expect(StatusMark.of(status: .running, planReady: true) == .spinner)
        #expect(StatusMark.of(status: .waiting, planReady: true) == .needsYou)
        #expect(StatusMark.of(status: .error, planReady: true) == .failed)
    }

    @Test func `VoiceOver reads the words the phone read before`() {
        #expect(StatusMark.label(status: .running) == "Working")
        #expect(StatusMark.label(status: .starting) == "Starting")
        #expect(StatusMark.label(status: .waiting) == "Needs you")
        #expect(StatusMark.label(status: .error) == "Failed")
        #expect(StatusMark.label(status: .paused) == "Paused")
        #expect(StatusMark.label(status: .queued) == "Queued")
        #expect(StatusMark.label(status: .stopped) == "Stopped")
        #expect(StatusMark.label(status: .watching) == "Watching")
        #expect(StatusMark.label(status: .idle, planReady: true) == "Plan ready")
    }
}
