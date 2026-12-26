import UserNotifications

/// The notification service extension: every alert the host sends is
/// `mutable-content`, and this adds two things before it shows. A question's
/// notice gets Answer and a held act's gets Send (`NoticeCategory`), whichever
/// version the host runs. And the host's name goes after the subtitle
/// ("temp-code on box"), when the phone pairs with two or more hosts
/// (`HostDirectory`, the App Group's defaults the app keeps current, which
/// also hold the name he gave each host). With one host, or no name on the
/// notice, the words are delivered untouched. It also takes away the notices
/// this one says are met: a finished thread's old question.
final class NotificationService: UNNotificationServiceExtension {
    private var handler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        handler = contentHandler
        guard let mutable = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        content = mutable
        if let tc = mutable.userInfo["tc"] as? [AnyHashable: Any], let category = NoticeCategory.of(tc) { mutable.categoryIdentifier = category }
        Self.addHost(to: mutable, hosts: HostDirectory.names())
        let center = UNUserNotificationCenter.current()
        nonisolated(unsafe) let deliver = contentHandler
        nonisolated(unsafe) let ready = mutable
        center.getDeliveredNotifications { shown in
            if let new = ready.userInfo["tc"] as? [AnyHashable: Any] {
                let met = shown.filter { NoticeCategory.met($0.request.content.userInfo["tc"] as? [AnyHashable: Any] ?? [:], by: new) }
                center.removeDeliveredNotifications(withIdentifiers: met.map(\.request.identifier))
            }
            deliver(ready)
        }
    }

    /// The system's deadline: deliver what there is.
    override func serviceExtensionTimeWillExpire() {
        if let handler, let content { handler(content) }
    }

    /// "temp-code on box": the host joins the subtitle only when several hosts are paired and the notice names one.
    static func addHost(to content: UNMutableNotificationContent, hosts: [String: String]) {
        guard let tc = content.userInfo["tc"] as? [AnyHashable: Any],
              let subtitle = HostDirectory.subtitle(content.subtitle, tc: tc, hosts: hosts) else { return }
        content.subtitle = subtitle
    }
}
