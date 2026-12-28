import SwiftUI
import TempCodeClient
import TempCodeContract
import UIKit

/// One thread's next message as he left it: the words, and the photos and sounds picked with them.
@MainActor @Observable
final class ThreadBox {
    let draft = ComposerDraft()
    var uploads: [ComposerUpload] = []
    /// How many photos this box has taken: the next one's number.
    var photoCount = 0
}

/// Every thread's box, by host and thread, for the life of the app; the words are saved too, so a relaunch brings them
/// back (`ThreadDrafts`, the client package's bounded store). Photos live in memory alone, as a project draft's do.
@MainActor
final class ThreadBoxes {
    static let shared = ThreadBoxes()
    private var boxes: [String: ThreadBox] = [:]
    private var saved = ThreadDrafts(saved: UserDefaults.standard.data(forKey: ThreadDrafts.key))
    private var leaving: (any NSObjectProtocol)?

    private init() {
        // The app may be ended in the background with no other word: what stands is written as it leaves the screen.
        leaving = NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { ThreadBoxes.shared.save() }
        }
    }

    func box(environmentId: String, sessionId: String) -> ThreadBox {
        let key = "\(environmentId)/\(sessionId)"
        if let box = boxes[key] { return box }
        let box = ThreadBox()
        if let words = saved.words(key) { box.draft.seed(words) }
        boxes[key] = box
        return box
    }

    /// Writes the words of every box held; a box sent or emptied leaves the store.
    func save() {
        var next = saved
        for (key, box) in boxes { next.keep(box.draft.text, for: key) }
        guard next != saved else { return }
        saved = next
        UserDefaults.standard.set(next.data, forKey: ThreadDrafts.key)
    }
}
