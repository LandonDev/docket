import Foundation
import TempCodeContract

/// Asks answered from afar on the phone (lane D1a, src/shared/farAsks.ts): an ask waiting on one of his computers,
/// as the box lists it. The words mirror the desktop's toast (MacBridgeCards.tsx `requestTitle`, `requestCode`):
/// the asking host, what it wants and on which computer, the command, the thread that asks.
public enum FarAskWords {
    /// Oldest first.
    public static func sorted(_ asks: [FarAsk]) -> [FarAsk] {
        asks.sorted { $0.request.createdAt < $1.request.createdAt }
    }

    /// "box wants to run on Mac mini", "box wants to use TextEdit on 16-inch".
    public static func title(_ ask: FarAsk) -> String {
        let r = ask.request
        if r.kind == .computer { return "\(r.hostName) wants to use \(r.computer?.app ?? "an app") on \(ask.computerName)" }
        return "\(r.hostName) wants to \(verb(r.method)) on \(ask.computerName)"
    }

    /// The command as he agrees to it: argv quoted, else the command string, else the path; a computer ask's steps.
    public static func code(_ ask: FarAsk) -> String {
        let r = ask.request
        if r.kind == .computer { return (r.computer?.actions ?? []).joined(separator: "\n") }
        if let argv = r.argv { return argv.map(quote).joined(separator: " ") }
        return r.command ?? r.path ?? ""
    }

    /// An always-ask (`sudo`, `launchctl`, a credential path) is answered here only after Face ID.
    public static func needsFaceID(_ ask: FarAsk) -> Bool { ask.floor != nil }

    /// What the system's sheet says it is for: "Allow sudo on Mac mini".
    public static func faceIDReason(_ ask: FarAsk, allow: Bool) -> String {
        "\(allow ? "Allow" : "Deny") \(ask.floor ?? "this") on \(ask.computerName)"
    }

    static func verb(_ method: FarAsk.Request.Method) -> String {
        switch method {
        case .macReadFile: "read"
        case .macListDir: "list"
        case .macFetchFile: "copy to the host"
        case .macRun: "run"
        case .macWriteFile: "write a file"
        case .macComputer: "use"
        default: "act"
        }
    }

    /// A word that a shell would split or read is single-quoted.
    static func quote(_ word: String) -> String {
        let plain = word.range(of: #"^[A-Za-z0-9_@%+=:,./-]+$"#, options: .regularExpression) != nil
        return plain ? word : "'" + word.replacingOccurrences(of: "'", with: #"'\''"#) + "'"
    }
}
