import Observation
import SwiftUI
import UIKit

/// When he last touched the app (a finger, a pointer's press or scroll, a
/// key), for the one rule that needs it: what is on screen counts as read
/// only while he is at the glass (the master board's seen mark,
/// Thread/Master/BoardFeed.swift; the desktop's `lastInput` in
/// master/feedSeen.ts). A recognizer on the window is asked whether it wants
/// each event before any view gets it; it notes the time and wants none, so
/// no touch is delayed, cancelled or handled here. An app brought forward, a
/// notice tapped on the lock screen and a scroll the code made are no touch.
@MainActor
final class TouchClock {
    static let shared = TouchClock()

    /// Epoch ms of the last event; 0 before the first.
    private(set) var lastMs = 0
    private var listeners: [UUID: () -> Void] = [:]
    /// Listeners hear a run of events once.
    private static let quietMs = 250

    /// An event arrived. Listeners are told at most four times a second.
    func touched() {
        let now = Int(Date.now.timeIntervalSince1970 * 1000)
        let told = now - lastMs >= Self.quietMs
        lastMs = now
        if told { for listener in listeners.values { listener() } }
    }

    /// Call `run` at his touches until `stop` is given the answer.
    func observe(_ run: @escaping () -> Void) -> UUID {
        let id = UUID()
        listeners[id] = run
        return id
    }

    func stop(_ id: UUID) {
        listeners[id] = nil
    }
}

/// Puts the clock's recognizer on the window this view lands in, once a window.
struct TouchClockAnchor: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView { AnchorView() }
    func updateUIView(_ view: UIView, context: Context) {}

    private final class AnchorView: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window, window.gestureRecognizers?.contains(where: { $0 is Spy }) != true else { return }
            window.addGestureRecognizer(Spy())
        }
    }

    /// Wants no event: it is asked of each one first, and that asking is the note.
    private final class Spy: UIGestureRecognizer {
        init() {
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
        }

        override func shouldReceive(_ event: UIEvent) -> Bool {
            TouchClock.shared.touched()
            return false
        }
    }
}

/// Whether the keyboard is up, for the app's run, kept from before any board is drawn (the app makes it at
/// launch): up from the moment it starts to rise until it has gone down whole, so the time it spends sliding
/// away over a board's rows is not time those rows could be read.
@MainActor @Observable
final class KeyboardWatch {
    static let shared = KeyboardWatch()

    private(set) var up = false
    @ObservationIgnored private var tokens: [NSObjectProtocol] = []

    private init() {
        let center = NotificationCenter.default
        tokens = [
            center.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.up = true }
            },
            center.addObserver(forName: UIResponder.keyboardDidHideNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.up = false }
            }
        ]
    }
}

