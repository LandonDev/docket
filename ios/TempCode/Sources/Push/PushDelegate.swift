import Foundation
import TempCodeClient
import TempCodeContract
import UIKit
import UserNotifications
import os

/// What the push delegate hands the app: tokens, taps, decisions and the
/// on-screen checks. `AppModel` conforms with what it already holds (the
/// registry, the router, the activities); the buttons' acts are written on
/// those (NoticeActs.swift).
@MainActor
protocol PushHandler: AnyObject {
    var registry: ClientRegistry { get }
    var router: NavigationRouter { get }
    var activities: ActivityCoordinator { get }
    func pushToken(_ hex: String)
    func pushTokenFailed(_ message: String)
    func pushTapped(_ target: PushTarget)
    func pushIsOnScreen(_ target: PushTarget) -> Bool
}

extension PushHandler {
    /// The notice's thread is one of a master's batch, as this phone holds it.
    func pushIsBatchThread(_ target: PushTarget) -> Bool {
        PushTarget.inBatch(registry.client(target.environmentId)?.session(target.sessionId))
    }

    /// The thread's Live Activity is on the lock screen: a foreground notice for it needs no banner.
    func pushHasLiveActivity(_ target: PushTarget) -> Bool {
        activities.isLive(ThreadKey(environmentId: target.environmentId, sessionId: target.sessionId))
    }
}

/// The UIKit side of push: the device token callbacks, the notification
/// categories and the notification centre's delegate. SwiftUI makes it
/// through `UIApplicationDelegateAdaptor`; `AppModel` names itself the
/// handler as it is made, and what came first waits for it (`ready`): the
/// tap or the button that launched the app is never dropped.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    @MainActor static weak var handler: PushHandler? {
        didSet {
            guard handler != nil else { return }
            for wait in early { wait.resume() }
            early = []
        }
    }
    @MainActor private static var early: [CheckedContinuation<Void, Never>] = []

    /// The handler, once there is one.
    @MainActor static func ready() async -> PushHandler {
        while true {
            if let handler { return handler }
            await withCheckedContinuation { early.append($0) }
        }
    }

    nonisolated private static let log = Logger(subsystem: "dev.landon.tempcode", category: "push")

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories(Self.categories())
        return true
    }

    /// The categories as the system takes them (`PushCategories`): every button but Deny and Skip asks for the phone's
    /// unlock first.
    nonisolated static func categories() -> Set<UNNotificationCategory> {
        Set(PushCategories.all.map { category in
            UNNotificationCategory(identifier: category.id, actions: category.actions.map(button), intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: category.hiddenPreview, options: [])
        })
    }

    nonisolated private static func button(_ action: PushCategory.Action) -> UNNotificationAction {
        switch action.option {
        case .destructive: UNNotificationAction(identifier: action.id, title: action.title, options: [.destructive])
        case .authenticationRequired: UNNotificationAction(identifier: action.id, title: action.title, options: [.authenticationRequired])
        case .opensApp: UNNotificationAction(identifier: action.id, title: action.title, options: [.authenticationRequired, .foreground])
        case .text: UNTextInputNotificationAction(identifier: action.id, title: action.title, options: [.authenticationRequired], textInputButtonTitle: "Send", textInputPlaceholder: "Your answer")
        }
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in PushDelegate.handler?.pushToken(hex) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        let message = error.localizedDescription
        Self.log.error("token registration failed: \(message, privacy: .public)")
        Task { @MainActor in PushDelegate.handler?.pushTokenFailed(message) }
    }

    // The completion-handler forms, finished on the main actor: UIKit updates
    // the scene's snapshot and state restoration inside the completion and
    // asserts the main thread there (the async forms returned on a
    // cooperative thread and aborted the app on the first real tap).

    /// A tap on a notification opens the thread and its card; its buttons decide the prompt, answer the question or
    /// take a held act to its Send (`NoticeAct`).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        // The payload is read here; only Sendable values cross to the main actor.
        let target = PushTarget(userInfo: response.notification.request.content.userInfo)
        let act = NoticeAct(response)
        let tapped = response.actionIdentifier == UNNotificationDefaultActionIdentifier
        // UIKit's handler is not Sendable in this SDK; it is made to be called once, on the main thread, which is where this lands.
        nonisolated(unsafe) let finish = completionHandler
        Task { @MainActor in
            let handler = await PushDelegate.ready()
            if let act {
                await handler.pushAct(act)
            } else if let target, tapped {
                handler.pushTapped(target)
            }
            finish()
        }
    }

    /// Delivery in the foreground: nothing for what is already met or is what he is looking at (its thread, or the
    /// list that shows it); the list only for a thread whose Live Activity already shows the change, unless it needs
    /// the person, for a batch thread's finish or silence (its master's to tell), and for a notice of Work's while
    /// the Digest is on screen; the banner otherwise.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let notice = Notice(userInfo: notification.request.content.userInfo)
        nonisolated(unsafe) let finish = completionHandler
        Task { @MainActor in
            NoticeSweep.shared.came()
            guard let notice, let handler = PushDelegate.handler else {
                finish([.banner, .sound, .list])
                return
            }
            finish(handler.pushShows(notice))
        }
    }

    /// The one route a tapped payload takes; the DEBUG proof feeds a payload here too.
    @MainActor static func route(_ userInfo: [AnyHashable: Any]) {
        guard let target = PushTarget(userInfo: userInfo) else { return }
        route(target)
    }

    @MainActor static func route(_ target: PushTarget) {
        handler?.pushTapped(target)
    }
}

/// The APNs gateway this build's token belongs to: what the provisioning
/// profile's `aps-environment` says; a build without one (the simulator) is sandbox.
enum ProvisioningProfile {
    static func apsEnvironment() -> PushRegistrar.Device.Environment {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url) else { return .sandbox }
        guard let text = String(data: data, encoding: .isoLatin1) else { return .sandbox }
        guard let range = text.range(of: "<key>aps-environment</key>") else { return .sandbox }
        let tail = text[range.upperBound...]
        guard let open = tail.range(of: "<string>"), let close = tail.range(of: "</string>", range: open.upperBound..<tail.endIndex) else { return .sandbox }
        return tail[open.upperBound..<close.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines) == "production" ? .production : .sandbox
    }
}

extension PushRegistrar.Device {
    typealias Environment = TempCodeContract.PushEnvironment
}
