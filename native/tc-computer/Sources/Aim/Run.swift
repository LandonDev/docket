#if canImport(AppKit)
import AppKit
import ComputerProtocol
import Foundation

/// The `aim` subcommand's process: the engine, stdin's lines in, stdout's lines out, gone with its parent.
@MainActor
public enum AimRun {
    public nonisolated static let usage = "aim [--out <dir>] [--no-watch] [--on-double aim|shot] [--accept-posted]"

    /// Parses the arguments after `aim`; nil when they do not parse.
    public static func options(_ args: [String]) -> AimEngine.Options? {
        var out = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("tc-aim", isDirectory: true)
        var watch = true
        var onDouble = AimEngine.OnDouble.aim
        var acceptPosted = false
        var i = 0
        while i < args.count {
            switch args[i] {
            case "--out" where i + 1 < args.count:
                out = URL(fileURLWithPath: args[i + 1], isDirectory: true)
                i += 1
            case "--no-watch":
                watch = false
            case "--accept-posted":
                acceptPosted = true
            case "--on-double" where i + 1 < args.count:
                guard let v = AimEngine.OnDouble(rawValue: args[i + 1]) else { return nil }
                onDouble = v
                i += 1
            default:
                return nil
            }
            i += 1
        }
        return AimEngine.Options(out: out, watch: watch, onDouble: onDouble, acceptPosted: acceptPosted)
    }

    /// `write`: one whole line to stdout, through the shell's own writer (stdout carries nothing else).
    public static func run(_ options: AimEngine.Options, write: @escaping (Data) -> Void) -> Never {
        // global monitors deliver only inside a real NSApplication event loop; accessory: no Dock icon, panels allowed
        NSApplication.shared.setActivationPolicy(.accessory)
        let engine = AimEngine(options: options) { out in
            guard let line = try? out.line() else { return }
            write(line)
        }
        engine.start()
        readLines { line in
            guard let parsed = try? AimIn.parse(line) else {
                FileHandle.standardError.write(Data("aim: a line it does not read\n".utf8))
                return
            }
            engine.handle(parsed)
        }
        // the app's update relaunch exits without telling us: notice the reparent and leave
        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in
            if getppid() == 1 { exit(0) }
        }
        NSApp.run()
        exit(0)
    }

    /// Each line of stdin on the main actor; the process ends at end of file.
    static func readLines(_ handle: @escaping @MainActor (Data) -> Void) {
        let buffer = LineBuffer()
        FileHandle.standardInput.readabilityHandler = { h in
            let data = h.availableData
            if data.isEmpty { DispatchQueue.main.async { exit(0) } }
            for line in buffer.feed(data) {
                DispatchQueue.main.async { MainActor.assumeIsolated { handle(line) } }
            }
        }
    }
}

/// Bytes in, whole lines out.
final class LineBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var pending = Data()

    func feed(_ data: Data) -> [Data] {
        lock.withLock {
            pending.append(data)
            var lines: [Data] = []
            while let i = pending.firstIndex(of: 0x0A) {
                let line = pending[pending.startIndex..<i]
                if !line.isEmpty { lines.append(Data(line)) }
                pending = Data(pending[pending.index(after: i)...])
            }
            return lines
        }
    }
}
#endif
