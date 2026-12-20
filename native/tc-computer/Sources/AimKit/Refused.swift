import Foundation

/// The apps capture never takes (§32.6): password managers and the system's password and Touch ID prompts.
/// They cannot be marked, and their windows are left out of a display picture. The list starts from
/// `REFUSED_ACT_BUNDLES` (src/main/server/computer/policy.ts); scripts' guard keeps the two in step.
public enum Refused {
    /// Exact bundle ids.
    public static let bundles: Set<String> = [
        // REFUSED_ACT_BUNDLES: the system's password and Touch ID prompts
        "com.apple.SecurityAgent",
        "com.apple.LocalAuthentication.UIAgent",
        // the system's own password stores
        "com.apple.Passwords",
        "com.apple.keychainaccess",
        "com.apple.Passwords-Settings.extension",
        // password managers
        "com.bitwarden.desktop",
        "com.lastpass.LastPass",
        "com.dashlane.dashlanephonefinal",
        "com.dashlane.Dashlane",
        "org.keepassxc.keepassxc",
        "com.keepassium.app",
        "com.enpass.Enpass-Desktop",
        "in.sinew.Enpass-Desktop",
        "me.proton.pass.electron",
        "com.nordpass.macos.NordPass",
        "com.roboform.RoboForm",
        "com.keeper.keeperpasswordmanager",
        "org.passwordstore.passforios",
    ]

    /// Bundle id prefixes: every 1Password app and helper, old and new.
    public static let prefixes: [String] = ["com.1password.", "com.agilebits."]

    /// Process names for a window whose app has no bundle id (the prompts run as agents).
    public static let names: Set<String> = ["SecurityAgent", "coreautha", "1Password", "Passwords", "Keychain Access"]

    /// Not refused, but never in a picture: Notification Center's banners hold other people's messages, and a
    /// display picture (§32.5) would carry whatever banner stood on screen at the freeze.
    public static let leftOutOfShots: Set<String> = ["com.apple.notificationcenterui"]

    public static func leftOut(bundle: String?) -> Bool {
        guard let bundle else { return false }
        return leftOutOfShots.contains(bundle.lowercased())
    }

    public static func refuses(bundle: String?, name: String?) -> Bool {
        if let bundle {
            let id = bundle.lowercased()
            if bundles.contains(where: { $0.lowercased() == id }) || prefixes.contains(where: { id.hasPrefix($0) }) { return true }
        }
        if let name, names.contains(name) { return true }
        return false
    }
}
